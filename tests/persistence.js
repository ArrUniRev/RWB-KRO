import assert from 'node:assert/strict'
import { one, pool } from '../server/dbRepository.js'
import sharp from 'sharp'

assert.equal(process.env.RVB_TEST, 'yes')
const get = async (path, options = {}) => {
  const r = await fetch('http://127.0.0.1:3000/api' + path, options)
  assert.equal(r.status, 200, path)
  return r
}
try {
  assert.equal((await one('SELECT count(*) n FROM resolution_acts')).n, 6)
  const row = await one(
    "SELECT media_id FROM media_files JOIN lost_requests USING(request_id) WHERE client_id='CL-9999999'",
  )
  const profiles = await (await get('/profiles')).json()
  const login = await get('/login', {
    method: 'POST',
    headers: { 'X-RVB': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(profiles.find((p) => p.role === 'PVZ')),
  })
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const data = await get('/media/' + row.media_id, { headers: { cookie } })
  const meta = await sharp(Buffer.from(await data.arrayBuffer())).metadata()
  assert.equal(meta.width, 100)
  assert.equal(meta.height, 100)
  assert.equal(meta.format, 'jpeg')
  console.log('OK. После пересоздания контейнеров сохранены шесть актов и доступен загруженный снимок.')
} finally {
  await pool.end()
}
