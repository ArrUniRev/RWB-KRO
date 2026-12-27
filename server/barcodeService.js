import { createHash } from 'node:crypto'
import { z } from 'zod'
import { transaction, incidentView, historySql, logEvent, check, rows, one } from './dbRepository.js'
import { candidates } from './matchingEngine.js'
import { normalize, attach, removeObjects } from './mediaService.js'

const code = z
  .string()
  .trim()
  .toUpperCase()
  .max(24)
  .regex(/^[A-Z0-9-]*$/)
const description = z.string().trim().max(1200)
const input = z.object({
  area_code: z.enum(['REPACK', 'STOCK', 'SORT', 'PVZ']),
  tare_barcode: code,
  box_number: code.default(''),
  route_number: code.default(''),
  workstation_code: code.min(1).max(16),
  description: description.default(''),
  pvz_hint: code.max(16).default(''),
})
const request = z.object({
  route_number: code.min(1),
  client_id: z.string().regex(/^CL-\d{7}$/),
  expected_sku: z
    .string()
    .trim()
    .regex(/^\d{1,32}$/),
  description: description.min(1),
})
const areas = { REPACK: ['REPACK'], WAREHOUSE: ['STOCK', 'SORT'], PVZ: ['PVZ'] }
async function withUploads(files, action) {
  const images = []
  for (const file of files || []) images.push(await normalize(file))
  const saved = []
  try {
    return await transaction((db) => action(db, images, saved))
  } catch (e) {
    await removeObjects(saved).catch((err) => console.error('Не завершена очистка MinIO', err.message))
    throw e
  }
}
export async function register(req, res) {
  const u = req.user
  const key = z.uuid().parse(req.get('Idempotency-Key'))
  const b = input.parse(req.body)
  check(areas[u.role_code]?.includes(b.area_code), 403, 'Недоступный участок')
  check(b.tare_barcode.startsWith('TARA-'), 400, 'Проверьте код тары. Он должен начинаться с TARA-')
  if (u.role_code === 'REPACK') check(b.box_number, 400, 'Укажите номер короба')
  const hash = createHash('sha256').update(JSON.stringify(b))
  for (const f of req.files || []) hash.update(createHash('sha256').update(f.buffer).digest())
  const fingerprint = hash.digest('hex')
  const result = await withUploads(req.files, async (db, images, saved) => {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [u.user_id + ':' + key])
    const prior = await one(
      incidentView + ' WHERE i.created_by=$1 AND i.registration_key=$2',
      [u.user_id, key],
      db,
    )
    if (prior) {
      check(prior.registration_hash === fingerprint, 409, 'Реквизиты повторной регистрации изменились')
      return { item: prior, replay: true }
    }
    const tare = await one(
      "SELECT * FROM problem_tares WHERE node_id=$1 AND tare_barcode=$2 AND status='OPEN' FOR SHARE",
      [u.parent_sc_id, b.tare_barcode],
      db,
    )
    check(tare, 400, 'Открытая тара с таким кодом в центре не найдена')
    const hint = u.role_code === 'PVZ' ? u.node_code : b.pvz_hint
    if (hint)
      check(
        await one(
          "SELECT 1 FROM logistics_nodes WHERE node_code=$1 AND parent_sc_id=$2 AND node_type='PVZ'",
          [hint, u.parent_sc_id],
          db,
        ),
        400,
        'ПВЗ не относится к центру',
      )
    const { id, date } = await one(
      "SELECT nextval('incidents_incident_id_seq') AS id,to_char(now(),'YYMMDD') AS date",
      [],
      db,
    )
    check(id <= 999999, 409, 'Исчерпана текущая серия кодов')
    const barcode = 'OBZ-' + u.sc + '-' + date + '-' + String(id).padStart(6, '0')
    const item = await one(
      `INSERT INTO incidents(incident_id,temp_barcode,node_id,tare_id,area_code,box_number,route_number,pvz_hint,
   workstation_code,extra_attributes,created_by,registration_key,registration_hash)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [
        id,
        barcode,
        u.node_id,
        tare.tare_id,
        b.area_code,
        b.box_number,
        b.route_number,
        hint,
        b.workstation_code,
        { description: b.description },
        u.user_id,
        key,
        fingerprint,
      ],
      db,
    )
    await logEvent(
      db,
      u,
      item,
      'CREATED',
      'Регистрация на участке ' + b.area_code + ', тара ' + tare.tare_barcode,
    )
    await attach(db, images, { incident_id: id }, saved)
    return { item: { ...item, tare_barcode: tare.tare_barcode }, replay: false }
  })
  delete result.item.registration_hash
  res.status(result.replay ? 200 : 201).json(result)
}
export async function registerLoss(req, res) {
  const b = request.parse(req.body)
  const value = await withUploads(req.files, async (db, images, saved) => {
    const item = await one(
      `INSERT INTO lost_requests(pvz_node_id,route_number,client_id,expected_sku,description)
  VALUES($1,$2,$3,$4,$5) RETURNING *`,
      [req.user.node_id, b.route_number, b.client_id, b.expected_sku, b.description],
      db,
    )
    await attach(db, images, { request_id: item.request_id }, saved)
    return item
  })
  res.status(201).json(value)
}
export async function transfer(req, res) {
  const u = req.user,
    code = z.string().trim().toUpperCase().parse(req.body.tare_barcode)
  const value = await transaction(async (db) => {
    const inc = await one(
      incidentView + ' WHERE i.incident_id=$1 AND n.parent_sc_id=$2 FOR UPDATE OF i',
      [req.params.id, u.parent_sc_id],
      db,
    )
    check(inc, 404, 'Карточка не найдена')
    check(inc.status === 'IN_KRO', 409, 'Разбор уже закрыт')
    const tare = await one(
      "SELECT * FROM problem_tares WHERE node_id=$1 AND tare_barcode=$2 AND status='OPEN' FOR SHARE",
      [u.parent_sc_id, code],
      db,
    )
    check(tare, 400, 'Проверьте код открытой тары')
    if (tare.tare_id !== inc.tare_id) {
      await db.query('UPDATE incidents SET tare_id=$1 WHERE incident_id=$2', [tare.tare_id, inc.incident_id])
      await logEvent(
        db,
        u,
        { ...inc, tare_id: tare.tare_id },
        'MOVED',
        'Перемещение из ' + inc.tare_barcode + ' в ' + code,
      )
    }
    return { tare_barcode: code }
  })
  res.json(value)
}
export async function scan(req, res) {
  const value = z.string().trim().toUpperCase().parse(req.body.barcode)
  check(value.startsWith('OBZ-'), 400, 'Нужен временный код с префиксом OBZ-')
  check(/^OBZ-[A-Z0-9]{4}-\d{6}-\d{6}$/.test(value), 400, 'Неверный формат временного кода')
  const card = await transaction(async (db) => {
    const inc = await one(
      incidentView + ' WHERE i.temp_barcode=$1 AND n.parent_sc_id=$2 FOR SHARE OF i',
      [value, req.user.parent_sc_id],
      db,
    )
    check(inc, 404, 'Карточка с таким кодом не найдена')
    delete inc.registration_hash
    delete inc.registration_key
    if (inc.status === 'IN_KRO') await logEvent(db, req.user, inc, 'KRO_OPEN', 'Открыта карточка в КРО')
    const history = await rows(
      historySql + ' WHERE i.incident_id=$1 ORDER BY h.event_time DESC,h.event_id DESC',
      [inc.incident_id],
      db,
    )
    const photos = await rows(
      "SELECT media_id FROM media_files WHERE incident_id=$1 AND uploaded_at>=now()-interval '1 year'",
      [inc.incident_id],
      db,
    )
    const act = await one('SELECT * FROM resolution_acts WHERE incident_id=$1', [inc.incident_id], db)
    return {
      ...inc,
      history,
      photos: photos.map((m) => m.media_id),
      act,
      candidates: act ? [] : await candidates(inc, db),
    }
  })
  res.json(card)
}
