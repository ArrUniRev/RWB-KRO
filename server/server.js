import express from 'express'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import cookieParser from 'cookie-parser'
import { z } from 'zod'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import selfsigned from 'selfsigned'
import { pool, rows, one, transaction, check, incidentView, historySql } from './dbRepository.js'
import { auth, allow, login, logout } from './authMiddleware.js'
import { transfer, register, registerLoss, scan } from './barcodeService.js'
import { upload, download, initStore, cleanExpired, storageReady } from './mediaService.js'
import { resolveIncident, getAct, report, exportReport } from './resolutionService.js'
import { seed, demoAccounts } from './seed.js'

const demo = process.env.DEMO_MODE === 'true'
const app = express()
app.set('trust proxy', 1)
app.use(
  helmet({
    strictTransportSecurity: false,
    contentSecurityPolicy: {
      directives: { 'upgrade-insecure-requests': null, 'img-src': ["'self'", 'blob:', 'data:'] },
    },
  }),
)
app.use('/api', express.json({ limit: '32kb' }), cookieParser(), (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    check(req.get('X-RVB') === '1', 403, 'Операция доступна только из приложения')
    if (req.get('origin'))
      check(req.get('origin') === req.protocol + '://' + req.get('host'), 403, 'Проверьте адрес приложения')
  }
  next()
})
app.param('id', (req, res, next, id) => {
  check(/^\d{1,15}$/.test(id), 400, 'Неверный номер записи')
  next()
})
app.get('/api/health', async (req, res) => {
  await pool.query('SELECT 1')
  check(await storageReady(), 503, 'Недоступно хранилище')
  res.json({ ok: true })
})
app.get('/api/status', (req, res) =>
  res.json({ authenticated: !!req.cookies[req.secure ? 'rvb_session' : 'rvb_local'] }),
)
app.get('/api/profiles', (req, res) => res.json(demo ? demoAccounts : []))
app.post(
  '/api/login',
  rateLimit({ limit: 80, windowMs: 60000, message: { message: 'Слишком много попыток. Подождите минуту.' } }),
  login,
)
app.use('/api', auth)
app.get('/api/me', (req, res) => res.json(req.user))
app.post('/api/logout', logout)
const registration = allow('REPACK', 'WAREHOUSE', 'PVZ')
app.get('/api/catalog', async (req, res) => {
  const sc = req.user.parent_sc_id
  res.json({
    nodes: await rows('SELECT * FROM logistics_nodes WHERE parent_sc_id=$1 ORDER BY node_id', [sc]),
    tares: await rows('SELECT * FROM problem_tares WHERE node_id=$1 ORDER BY tare_id', [sc]),
  })
})
app.get('/api/incidents', allow('KRO', 'PVZ', 'WAREHOUSE', 'REPACK'), async (req, res) => {
  const u = req.user
  const records = await rows(
    incidentView +
      ` WHERE n.parent_sc_id=$1 AND
  (CASE WHEN $2='KRO' THEN i.status='IN_KRO' WHEN $2='PVZ' THEN i.node_id=$3 ELSE true END)
  ORDER BY i.incident_id DESC`,
    [u.parent_sc_id, u.role_code, u.node_id],
  )
  res.json(records.map(({ registration_hash, registration_key, ...record }) => record))
})
app.post('/api/incidents', registration, upload, register)
app.post('/api/incidents/:id/move', allow('WAREHOUSE', 'REPACK'), transfer)
app.get('/api/requests', allow('PVZ'), async (req, res) => {
  res.json(
    await rows(
      `SELECT r.*,ARRAY(SELECT media_id FROM media_files m WHERE m.request_id=r.request_id AND uploaded_at>=now()-interval '1 year') photos
 FROM lost_requests r WHERE pvz_node_id=$1 ORDER BY request_id DESC`,
      [req.user.node_id],
    ),
  )
})
app.post('/api/requests', allow('PVZ'), upload, registerLoss)
app.get('/api/media/:id', download)
app.post('/api/scan', allow('KRO'), scan)
app.post('/api/incidents/:id/resolve', allow('KRO'), resolveIncident)
app.get(['/api/acts/:id.pdf', '/api/acts/:id'], allow('KRO', 'MANAGER', 'ADMIN'), getAct)
app.get('/api/report', allow('MANAGER'), async (req, res) =>
  res.json(await report(req.user, req.query.period)),
)
app.get(['/api/report.pdf', '/api/report.csv'], allow('MANAGER'), exportReport)
app.get('/api/events', allow('ADMIN'), async (req, res) => {
  const q = z.string().trim().max(80).default('').parse(req.query.q)
  res.json(
    await rows(
      historySql +
        ` WHERE n.parent_sc_id=$1 AND strpos(upper(concat_ws(' ',u.employee_id,i.temp_barcode,h.event_type,h.comment)),upper($2::text))>0
 ORDER BY h.event_time DESC,h.event_id DESC LIMIT 300`,
      [req.user.parent_sc_id, q],
    ),
  )
})
app.get('/api/users', allow('ADMIN'), async (req, res) =>
  res.json({
    roles: await rows('SELECT role_id,title,role_code FROM roles ORDER BY role_id'),
    users: await rows(
      `SELECT u.user_id,u.employee_id,u.is_active,u.role_id,n.node_code,n.node_type,u.locked_until>now() AS locked
 FROM users u JOIN logistics_nodes n USING(node_id) WHERE n.parent_sc_id=$1 ORDER BY user_id`,
      [req.user.parent_sc_id],
    ),
  }),
)
app.patch('/api/users/:id', allow('ADMIN'), async (req, res) => {
  const b = z.object({ role_id: z.number().int().min(1).max(6), is_active: z.boolean() }).parse(req.body)
  check(req.user.user_id !== Number(req.params.id), 400, 'Собственную роль менять нельзя')
  const user = await one(
    `UPDATE users u SET role_id=$1,is_active=$2,session_version=session_version+1,failed_attempts=0,locked_until=NULL
 FROM logistics_nodes n WHERE n.node_id=u.node_id AND n.parent_sc_id=$3 AND u.user_id=$4 AND (n.node_type='PVZ')=($1=3) RETURNING u.employee_id`,
    [b.role_id, b.is_active, req.user.parent_sc_id, req.params.id],
  )
  res.json(check(user, 400, 'Роль несовместима с узлом сотрудника'))
})
app.post('/api/tares', allow('ADMIN', 'MANAGER'), async (req, res) => {
  const bc = z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^TARA-[A-Z0-9]{4}-\d{3}$/)
    .parse(req.body.tare_barcode)
  check(bc.split('-')[1] === req.user.sc, 400, 'Код тары относится к другому СЦ')
  res
    .status(201)
    .json(
      await one("INSERT INTO problem_tares(tare_barcode,node_id,status) VALUES ($1,$2,'OPEN') RETURNING *", [
        bc,
        req.user.parent_sc_id,
      ]),
    )
})
app.patch('/api/tares/:id', allow('ADMIN', 'MANAGER'), async (req, res) => {
  const status = z.enum(['OPEN', 'IN_TRANSIT', 'CLOSED']).parse(req.body.status)
  res.json(
    await transaction(async (db) => {
      const id = req.params.id
      check(
        await one(
          'SELECT 1 FROM problem_tares WHERE tare_id=$1 AND node_id=$2 FOR UPDATE',
          [id, req.user.parent_sc_id],
          db,
        ),
        404,
        'Тара не найдена',
      )
      if (status === 'CLOSED')
        check(
          !(await one("SELECT 1 FROM incidents WHERE tare_id=$1 AND status='IN_KRO'", [id], db)),
          409,
          'В таре остались неразобранные товары',
        )
      return one('UPDATE problem_tares SET status=$2 WHERE tare_id=$1 RETURNING *', [id, status], db)
    }),
  )
})
app.use('/api', (req, res) => res.status(404).json({ message: 'Нет такой операции' }))
app.use(express.static('dist'))
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err)
  let status = err.status || 500,
    message = err.publicMessage
  if (err.name === 'ZodError') {
    status = 400
    message = 'Проверьте заполнение поля ' + (err.issues[0]?.path?.join('.') || 'формы')
  }
  if (err.name === 'MulterError') {
    status = 413
    message = 'Допускается до пяти снимков по 5 МБ каждый'
  }
  if (err.code === '23505') {
    status = 409
    message = 'Запись с таким кодом уже есть'
  }
  if (status >= 500) console.error(err.message)
  res.status(status).json({ message: message || 'Операция не выполнена. Повторите попытку.' })
})
async function certificate() {
  const dir = process.env.CERT_DIR
  if (!dir || (existsSync(dir + '/localhost.crt') && existsSync(dir + '/localhost.key'))) return
  const pair = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], {
    notAfterDate: new Date(Date.now() + 180 * 86400000),
    keySize: 2048,
    algorithm: 'sha256',
    extensions: [
      {
        name: 'subjectAltName',
        altNames: [
          { type: 2, value: 'localhost' },
          { type: 7, ip: '127.0.0.1' },
        ],
      },
    ],
  })
  await writeFile(dir + '/localhost.key', pair.private, { mode: 0o600 })
  await writeFile(dir + '/localhost.crt', pair.cert)
}
await certificate()
await initStore()
if (demo) await seed()
await cleanExpired()
setInterval(() => cleanExpired().catch((e) => console.error(e.message)), 86400000).unref()
const server = app.listen(3000, '0.0.0.0', () => console.log('RVB KRO ready'))
process.on('SIGTERM', () => server.close(() => pool.end()))
