import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { pool, rows, one } from '../server/dbRepository.js'
import { test, after } from 'node:test'
if (process.env.RVB_TEST !== 'yes')
  throw Error('Для интеграционных испытаний нужен отдельный тестовый проект')
const root = 'http://127.0.0.1:3000/api'
function session() {
  let cookie = ''
  return async (path, body, expected = 200, extra = {}, method = body ? 'POST' : 'GET') => {
    const multi = body instanceof FormData
    const r = await fetch(root + path, {
      method,
      headers: {
        cookie,
        'X-RVB': '1',
        ...(!multi && body ? { 'Content-Type': 'application/json' } : {}),
        ...extra,
      },
      body: multi ? body : JSON.stringify(body),
    })
    if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
    if (![expected].flat().includes(r.status))
      throw Error(path + ' ' + r.status + ' вместо ' + expected + ' ' + (await r.text()).slice(0, 200))
    return r.headers.get('content-type')?.includes('application/json')
      ? r.json()
      : Buffer.from(await r.arrayBuffer())
  }
}
after(async () => pool.end())
const anon = session()
const accounts = await anon('/profiles')
const auth = async (role) => {
  const client = session()
  const u = await client(
    '/login',
    accounts.find((a) => a.role === role),
  )
  assert.equal(u.role_code, role)
  return client
}
const prefix = 'OBZ-SC04-261225-0000'
const form = {
  area_code: 'REPACK',
  box_number: 'BOX-849201',
  route_number: 'R-88412',
  workstation_code: 'TBL-14',
  tare_barcode: 'TARA-SC04-012',
  description: 'Кроссовки белые 41',
  pvz_hint: 'PVZ-1482',
}
const r = await auth('REPACK'),
  k = await auth('KRO'),
  p = await auth('PVZ'),
  m = await auth('MANAGER'),
  a = await auth('ADMIN'),
  w = await auth('WAREHOUSE')
const key = { 'Idempotency-Key': randomUUID() }
const initial = await m('/report')
assert.equal(initial.acts.length, 3, 'Требуется исходный тестовый набор')
assert.equal(initial.waiting, 3)
let inc
test('01. Ошибка тары не создаёт карточку', async () => {
  await r('/incidents', { ...form, tare_barcode: 'INCORRECT' }, 400, key)
  assert.equal((await m('/report')).waiting, 3)
})
test('02. Регистрация, запись CREATED и повтор с тем же ключом', async () => {
  const x = await r('/incidents', form, 201, key)
  inc = x.item
  assert.match(inc.temp_barcode, /^OBZ-SC04-\d{6}-000021$/)
  const replay = await r('/incidents', form, 200, key)
  assert.equal(replay.item.incident_id, inc.incident_id)
  await r('/incidents', { ...form, route_number: 'R-007' }, 409, key)
  const events = await a('/events?q=' + inc.temp_barcode)
  assert.deepEqual(
    events.map((e) => e.event_type),
    ['CREATED'],
  )
})
test('03. Префикс товара отклонён', async () => {
  await k('/scan', { barcode: '123456' }, 400)
})
test('04. Корректный OBZ без карточки', async () => {
  await k('/scan', { barcode: 'OBZ-SC04-261225-999999' }, 404)
})
test('05. Список для карточки № 18. Фотография загружается из MinIO', async () => {
  const view = await k('/scan', { barcode: prefix + '18' })
  assert.deepEqual(
    view.candidates.map((c) => [c.request_id, c.total]),
    [
      [501, 100],
      [504, 73],
      [503, 41],
      [502, 28],
    ],
  )
  const media = await k('/media/' + view.candidates[0].photos[0])
  assert.equal((await sharp(media).metadata()).format, 'jpeg')
  await w('/media/1', undefined, 404)
})
const found = { act_type: 'DOK-4', confirmed: true, request_id: 501, duration_min: 6 }
const missing = { act_type: 'DOK-5', confirmed: true, reason: 'Нет совпадения', duration_min: 18 }
test('06. ДОК-4 закрывает и находку, и заявку одной транзакцией', async () => {
  const act = await k('/incidents/18/resolve', found, 201)
  assert.equal(act.restored_sku, '184920311')
  assert.equal((await k('/scan', { barcode: prefix + '18' })).status, 'IDENTIFIED')
  assert.equal((await p('/requests')).find((x) => x.request_id === 501).status, 'MATCHED')
  assert.equal((await k('/acts/' + act.act_id + '.pdf')).subarray(0, 5).toString(), '%PDF-')
  await k('/incidents/18/resolve', found, 409)
})
test('07. Нельзя оформить ДОК-5 без подтверждения', async () => {
  await k('/incidents/20/resolve', { ...missing, confirmed: false }, 400)
  assert.equal((await m('/report')).acts.length, 4)
  assert.equal((await k('/scan', { barcode: prefix + '20' })).status, 'IN_KRO')
})
test('08. ДОК-5 и сводка из 5 актов. Экспорт CSV и PDF', async () => {
  await k('/incidents/20/resolve', missing, 201)
  assert.equal((await k('/scan', { barcode: prefix + '20' })).status, 'UNIDENTIFIED')
  const x = await m('/report')
  assert.deepEqual([x.identified, x.unidentified, x.rate, x.average, x.waiting], [3, 2, 60, 15, 2])
  const records = (await m('/report.csv')).toString().split('\r\n')
  assert.equal(records.length, 6)
  assert.ok(records.every((row) => row.split(';').length === 7))
  assert.equal((await m('/report.pdf')).subarray(0, 5).toString(), '%PDF-')
})
test('09. Граница 7 суток на сервере и исключение закрытых заявок', async () => {
  for (const [id, delta, status] of [
    [801, 0, 'OPEN'],
    [802, 7, 'OPEN'],
    [803, 8, 'OPEN'],
    [804, 0, 'MATCHED'],
  ]) {
    await pool.query(
      `INSERT INTO lost_requests(request_id,pvz_node_id,route_number,client_id,expected_sku,description,status,created_at)
  SELECT $1,2,'R-11111','CL-9000000','12345','контроль',$2,created_at+$3*interval '1 day' FROM incidents WHERE incident_id=19`,
      [id, status, delta],
    )
  }
  const card = await k('/scan', { barcode: prefix + '19' })
  assert.deepEqual(
    card.candidates
      .map((c) => c.request_id)
      .filter((id) => id >= 801)
      .sort(),
    [801, 802],
  )
})
test('Перемещение в другую тару и неизменяемость журнала', async () => {
  await w('/incidents/21/move', { tare_barcode: 'TARA-SC04-014' })
  assert.equal((await a('/events?q=' + inc.temp_barcode))[0].event_type, 'MOVED')
  for (const op of [
    'UPDATE barcode_history SET comment=comment WHERE false',
    'DELETE FROM barcode_history WHERE false',
  ])
    await assert.rejects(pool.query(op), { code: '42501' })
})
test('Параллельная регистрация с одним ключом создаёт одну запись', async () => {
  const id = { 'Idempotency-Key': randomUUID() }
  const results = await Promise.all([1, 2].map(() => r('/incidents', form, [200, 201], id)))
  assert.deepEqual(results.map((x) => x.replay).sort(), [false, true])
  assert.equal(
    (await one('SELECT count(*) n FROM incidents WHERE registration_key=$1', [id['Idempotency-Key']])).n,
    1,
  )
  assert.equal((await r('/incidents', form, 200, id)).replay, true)
})
test('Два одновременных подтверждения одной карточки дают один акт', async () => {
  const responses = await Promise.allSettled([
    k('/incidents/19/resolve', missing, 201),
    k('/incidents/19/resolve', missing, 201),
  ])
  assert.equal(responses.filter((x) => x.status === 'fulfilled').length, 1)
  assert.match(responses.find((x) => x.status === 'rejected').reason.message, /409/)
  assert.equal((await one('SELECT count(*) n FROM resolution_acts WHERE incident_id=19')).n, 1)
})
test('Повторная привязка уже закрытой заявки не закрывает другую карточку', async () => {
  await k('/incidents/21/resolve', found, 409)
  assert.equal((await k('/scan', { barcode: inc.temp_barcode })).status, 'IN_KRO')
})
test('Сеансы и проверка прав. Собственный ПВЗ и другой центр', async () => {
  await anon('/report', undefined, 401)
  await w('/incidents/21/resolve', missing, 403)
  await p('/events', undefined, 403)
  await m('/users', undefined, 403)
  await p('/media/2', undefined, 404)
  assert.ok((await p('/requests')).every((q) => q.pvz_node_id === 2))
  await pool.query("INSERT INTO logistics_nodes VALUES(99,'SC99','SC','Контроль',99)")
  await pool.query("INSERT INTO problem_tares VALUES(99,'TARA-SC99-001',99,'OPEN')")
  await r('/incidents', { ...form, tare_barcode: 'TARA-SC99-001' }, 400, { 'Idempotency-Key': randomUUID() })
  assert.ok(!(await k('/catalog')).nodes.some((n) => n.node_id === 99))
  await a('/users/2', { role_id: 2, is_active: false }, 200, {}, 'PATCH')
  await w('/incidents', undefined, 401)
  await a('/users/2', { role_id: 2, is_active: true }, 200, {}, 'PATCH')
})
test('Авторизованная загрузка снимка, очистка метаданных и фильтрация', async () => {
  const buf = await sharp({ create: { width: 100, height: 100, channels: 3, background: 'blue' } })
    .jpeg()
    .withMetadata()
    .toBuffer()
  function body(bytes, type) {
    const f = new FormData()
    for (const [key, value] of Object.entries({
      route_number: 'R-77777',
      client_id: 'CL-9999999',
      expected_sku: '124568559',
      description: 'Синий чехол',
    }))
      f.set(key, value)
    f.set('photos', new Blob([bytes], { type }), 'file.jpg')
    return f
  }
  await p('/requests', body(Buffer.from('invalid'), 'image/jpeg'), 415)
  await p('/requests', body(buf, 'image/png'), 415)
  await p('/requests', body(Buffer.alloc(5242881), 'image/jpeg'), 413)
  const saved = await p('/requests', body(buf, 'image/jpeg'), 201)
  const item = (await p('/requests')).find((i) => i.request_id === saved.request_id)
  assert.equal(item.photos.length, 1)
  const image = await p('/media/' + item.photos[0])
  assert.ok(!(await sharp(image).metadata()).exif)
})
test('После 5 ошибок пароль блокируется на 15 минут', async () => {
  const profile = accounts.find((a) => a.role === 'WAREHOUSE')
  for (let i = 1; i <= 5; i++)
    await anon('/login', { ...profile, password: 'incorrect' }, i === 5 ? 429 : 401)
  await anon('/login', profile, 429)
  assert.ok(
    (await one("SELECT locked_until>now()+interval '14 minutes' AS locked FROM users WHERE user_id=2"))
      .locked,
  )
})
