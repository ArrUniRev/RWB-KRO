import { readFile } from 'node:fs/promises'
import bcrypt from 'bcryptjs'
import sharp from 'sharp'
import { one, transaction } from './dbRepository.js'
import { put } from './mediaService.js'

export const fixture = JSON.parse(await readFile(new URL('../db/fixture.json', import.meta.url), 'utf8'))
// Только локальный стенд. Пароли синтетических профилей совпадают с HTML.
export const demoAccounts = fixture.users.map((u) => {
  const role = fixture.roles.find((r) => r.role_id === u.role_id)
  return {
    employee_id: u.employee_id,
    title: role.title,
    role: role.role_code,
    password: role.role_code === 'ADMIN' ? 'admin123456!' : 'demo123456',
  }
})
async function seedRow(db, name, row) {
  // Имена таблиц и столбцов берутся только из локального набора.
  const keys = Object.keys(row)
  await db.query(
    'INSERT INTO ' +
      name +
      ' (' +
      keys.join(',') +
      ') VALUES (' +
      keys.map((_, i) => '$' + (i + 1)).join(',') +
      ')',
    Object.values(row),
  )
}
export async function seed() {
  await transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(19425)')
    if (await one('SELECT 1 FROM roles LIMIT 1', [], db)) return
    for (const [table, records] of Object.entries(fixture)) {
      for (const data of records) {
        const row = { ...data }
        if (table === 'roles') {
          row.permissions = { tabs: row.tabs }
          delete row.tabs
        }
        if (table === 'users') {
          const demo = demoAccounts.find((a) => a.employee_id === row.employee_id)
          row.password_hash = await bcrypt.hash(demo.password, 10)
        }
        if (table === 'barcode_history')
          row.employee_id = fixture.users.find((u) => u.employee_id === row.employee_id).user_id
        if (table === 'resolution_acts') {
          row.duration_source = 'fixture'
          row.restored_sku ||= null
          row.new_barcode ||= null
        }
        if (table === 'media_files') {
          const [caption, sku, color] = row.preview
          const svg =
            '<svg xmlns="http://www.w3.org/2000/svg" width="560" height="360"><rect width="560" height="360" fill="' +
            color +
            '"/><text x="30" y="160" fill="white" font-size="32">' +
            caption +
            '</text><text x="30" y="214" fill="white" font-size="22">' +
            sku +
            '</text></svg>'
          const body = await sharp(Buffer.from(svg)).jpeg().toBuffer()
          await put(body, row.s3_key, row.mime_type)
          row.size_bytes = body.length
          delete row.preview
        }
        await seedRow(db, table, row)
      }
    }
    for (const [table, key] of Object.entries({
      problem_tares: 'tare_id',
      incidents: 'incident_id',
      lost_requests: 'request_id',
      media_files: 'media_id',
      resolution_acts: 'act_id',
      barcode_history: 'event_id',
    })) {
      await db.query('SELECT setval(pg_get_serial_sequence($1,$2),max(' + key + ')) FROM ' + table, [
        table,
        key,
      ])
    }
  })
}
