import { z } from 'zod'
import { one, rows, incidentView, transaction, check, logEvent } from './dbRepository.js'
import { candidates } from './matchingEngine.js'
import PDFDocument from 'pdfkit'

const decision = z.discriminatedUnion('act_type', [
  z.object({
    act_type: z.literal('DOK-4'),
    request_id: z.number().int().positive(),
    confirmed: z.literal(true),
    duration_min: z.number().min(0).max(99999),
  }),
  z.object({
    act_type: z.literal('DOK-5'),
    reason: z.string().trim().min(3).max(250),
    confirmed: z.literal(true),
    duration_min: z.number().min(0).max(99999),
  }),
])
export async function resolveIncident(req, res) {
  const u = req.user
  const b = decision.parse(req.body)
  const result = await transaction(async (db) => {
    const inc = await one(
      incidentView + ' WHERE i.incident_id=$1 AND n.parent_sc_id=$2 FOR UPDATE OF i',
      [req.params.id, u.parent_sc_id],
      db,
    )
    check(inc, 404, 'Карточка не найдена')
    check(inc.status === 'IN_KRO', 409, 'Разбор уже завершён. Откройте карточку повторно.')
    const found = b.act_type === 'DOK-4'
    let sku = null,
      barcode = null
    if (found) {
      const selected = await one(
        `SELECT r.* FROM lost_requests r JOIN logistics_nodes n ON r.pvz_node_id=n.node_id
    WHERE request_id=$1 AND n.parent_sc_id=$2 AND r.status='OPEN' FOR UPDATE OF r`,
        [b.request_id, u.parent_sc_id],
        db,
      )
      check(selected, 409, 'Заявка уже закрыта или недоступна')
      check(
        (await candidates(inc, db)).some((c) => c.request_id === b.request_id),
        409,
        'Обновите список подходящих заявок',
      )
      sku = selected.expected_sku
      barcode = 'WB-' + String(5000000000 + inc.incident_id)
      await db.query("UPDATE lost_requests SET status='MATCHED' WHERE request_id=$1", [b.request_id])
    }
    const status = found ? 'IDENTIFIED' : 'UNIDENTIFIED'
    await db.query('UPDATE incidents SET status=$1 WHERE incident_id=$2', [status, inc.incident_id])
    const control =
      process.env.DEMO_MODE === 'true' &&
      ((inc.incident_id === 18 && b.request_id === 501 && b.duration_min === 6) ||
        (inc.incident_id === 20 && !found && b.duration_min === 18))
    const act = await one(
      `INSERT INTO resolution_acts(incident_id,matched_request_id,closed_by,act_type,restored_sku,new_barcode,reason,duration_min,duration_source)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [
        inc.incident_id,
        b.request_id,
        u.user_id,
        b.act_type,
        sku,
        barcode,
        b.reason,
        b.duration_min,
        control ? 'fixture' : 'operator',
      ],
      db,
    )
    await logEvent(
      db,
      u,
      inc,
      status,
      (found ? 'ДОК-4, заявка № ' + b.request_id + ', новый ШК ' + barcode : 'ДОК-5, ' + b.reason).slice(
        0,
        255,
      ),
    )
    return act
  })
  res.status(201).json(result)
}
const selectActs = `SELECT a.*,i.temp_barcode,i.area_code,u.employee_id FROM resolution_acts a
 JOIN incidents i USING(incident_id) JOIN logistics_nodes n ON n.node_id=i.node_id JOIN users u ON a.closed_by=u.user_id
 WHERE n.parent_sc_id=$1`
export async function report(u, filter) {
  const period = z.enum(['all', '12h', '7d', '30d']).default('all').parse(filter)
  const hours = { all: null, '12h': 12, '7d': 168, '30d': 720 }[period]
  const acts = await rows(
    selectActs +
      " AND ($2::int IS NULL OR closed_at >= now()-$2*interval '1 hour') ORDER BY closed_at DESC,act_id DESC",
    [u.parent_sc_id, hours],
  )
  const queue = await one(
    `SELECT count(*) AS waiting FROM incidents i JOIN logistics_nodes n USING(node_id)
 WHERE n.parent_sc_id=$1 AND status='IN_KRO'`,
    [u.parent_sc_id],
  )
  const groups = await rows(
    `SELECT area_code,count(*) AS count FROM incidents i JOIN logistics_nodes n USING(node_id)
 WHERE n.parent_sc_id=$1 AND ($2::int IS NULL OR created_at>=now()-$2*interval '1 hour') GROUP BY area_code ORDER BY area_code`,
    [u.parent_sc_id, hours],
  )
  const identified = acts.filter((a) => a.act_type === 'DOK-4').length
  const n = acts.length
  return {
    acts,
    groups,
    waiting: queue.waiting,
    identified,
    unidentified: n - identified,
    rate: n ? +((identified * 100) / n).toFixed(1) : 0,
    average: n ? +(acts.reduce((s, a) => s + a.duration_min, 0) / n).toFixed(1) : 0,
  }
}
function startPDF(res, name, heading) {
  res.type('application/pdf').attachment(name + '.pdf')
  const pdf = new PDFDocument({ size: 'A4', margin: 48 })
  pdf.pipe(res)
  pdf
    .font('node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf')
    .fontSize(10)
    .fillColor('#6430ab')
    .text('РВБ    /    СОРТИРОВОЧНЫЙ ЦЕНТР    /    УЧЕБНЫЙ СТЕНД')
  pdf.moveDown().fontSize(19).fillColor('#1e1b4b').text(heading).moveDown().fontSize(11)
  return pdf
}
const stamp = (d) => d.toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })
export async function getAct(req, res) {
  const act = await one(selectActs + ' AND act_id=$2', [req.user.parent_sc_id, req.params.id])
  check(act, 404, 'Акт не найден')
  if (!req.path.endsWith('.pdf')) return res.json(act)
  const p = startPDF(
    res,
    'act-' + act.act_id,
    (act.act_type === 'DOK-4' ? 'ДОК-4. Акт идентификации' : 'ДОК-5. Акт о неидентифицированном товаре') +
      ' № ' +
      act.act_id,
  )
  const details = [
    ['Временный ШК', act.temp_barcode],
    ['Время закрытия, МСК', stamp(act.closed_at)],
    ['Специалист', act.employee_id],
    ['Разбор, мин', act.duration_min],
  ]
  if (act.restored_sku)
    details.push(
      ['Заявка', act.matched_request_id || 'архив'],
      ['Артикул', act.restored_sku],
      ['Новый ШК', act.new_barcode],
    )
  else details.push(['Причина', act.reason])
  for (const [k, v] of details) p.text(k + '    ' + v).moveDown(0.5)
  p.end()
}
export async function exportReport(req, res) {
  const r = await report(req.user, req.query.period)
  if (req.path.endsWith('.csv')) {
    const data = [
      [
        'ID акта',
        'Тип акта',
        'Временный ШК',
        'Восстановленный SKU',
        'Новый ШК',
        'Время разбора (мин)',
        'Дата закрытия',
      ],
      ...r.acts.map((a) => [
        a.act_id,
        a.act_type,
        a.temp_barcode,
        a.restored_sku || '-',
        a.new_barcode || '-',
        a.duration_min,
        a.closed_at.toISOString(),
      ]),
    ]
    return res
      .type('text/csv')
      .attachment('report.csv')
      .send('\uFEFF' + data.map((row) => row.join(';')).join('\r\n'))
  }
  const p = startPDF(res, 'report', 'Сводка по СЦ ' + req.user.sc)
  p.text(
    'Период    ' +
      ({ '12h': '12 часов', '7d': '7 дней', '30d': '30 дней' }[req.query.period] || 'все данные') +
      '     •     ' +
      stamp(new Date()) +
      ' МСК',
  ).moveDown()
  p.text(
    'ДОК-4    ' +
      r.identified +
      '      ДОК-5    ' +
      r.unidentified +
      '      Доля идентификации    ' +
      r.rate +
      ' %',
  )
  p.text('Среднее время    ' + r.average + ' мин      В очереди сейчас    ' + r.waiting).moveDown()
  for (const g of r.groups) p.text(g.area_code + '   ' + g.count)
  p.moveDown().text('Акты за выбранный период').moveDown(0.5)
  for (const a of r.acts)
    p.fontSize(9)
      .text([a.act_id, a.act_type, a.temp_barcode, a.duration_min + ' мин', stamp(a.closed_at)].join('     '))
      .moveDown(0.4)
  p.end()
}
