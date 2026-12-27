import pg from 'pg'
pg.types.setTypeParser(20, Number)
pg.types.setTypeParser(1700, Number)
export const pool = new pg.Pool({
  max: 8,
  connectionTimeoutMillis: 5000,
  options: '-c timezone=Europe/Moscow',
})
export const rows = async (sql, params = [], client = pool) => (await client.query(sql, params)).rows
export const one = async (...args) => (await rows(...args))[0]
export async function transaction(fn) {
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    const result = await fn(db)
    await db.query('COMMIT')
    return result
  } catch (err) {
    await db.query('ROLLBACK')
    throw err
  } finally {
    db.release()
  }
}
export function check(value, status, message) {
  if (!value) throw Object.assign(new Error(message), { status, publicMessage: message })
  return value
}
export const incidentView = `SELECT i.*, n.parent_sc_id, t.tare_barcode, n.node_code FROM incidents i
 JOIN logistics_nodes n USING(node_id) JOIN problem_tares t ON t.tare_id=i.tare_id`
export async function logEvent(db, user, inc, event, comment) {
  await db.query(
    `INSERT INTO barcode_history (employee_id,incident_id,node_id,tare_id,event_type,comment)
 VALUES ($1,$2,$3,$4,$5,$6)`,
    [user.user_id, inc.incident_id, user.node_id, inc.tare_id, event, comment],
  )
}
export const historySql = `SELECT h.event_id,h.event_type,h.comment,h.event_time,u.employee_id,i.temp_barcode,t.tare_barcode,
 n.parent_sc_id,i.incident_id FROM barcode_history h JOIN users u ON h.employee_id=u.user_id
 JOIN incidents i USING(incident_id) JOIN logistics_nodes n ON i.node_id=n.node_id JOIN problem_tares t ON h.tare_id=t.tare_id`
