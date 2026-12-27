import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { one, transaction, check, pool } from './dbRepository.js'

const secret = process.env.JWT_SECRET
check(secret?.length >= 32, 500, 'Требуется ключ JWT_SECRET')
const cookie = (req) => (req.secure ? 'rvb_session' : 'rvb_local')
const attrs = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' }
const userSQL = `SELECT u.user_id,u.employee_id,u.node_id,u.role_id,u.is_active,u.session_version,
 r.role_code,r.title,r.permissions,n.node_code,n.parent_sc_id, sc.node_code AS sc,
 u.password_since + (CASE r.role_code WHEN 'ADMIN' THEN 60 ELSE 90 END)*interval '1 day' <= now() AS expired
 FROM users u JOIN roles r USING(role_id) JOIN logistics_nodes n USING(node_id)
 JOIN logistics_nodes sc ON n.parent_sc_id=sc.node_id`

const credentials = z.object({
  employee_id: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^EMP-\d{6}$/),
  password: z.string().min(1).max(72),
})
export async function login(req, res) {
  const { employee_id, password } = credentials.parse(req.body)
  const result = await transaction(async (db) => {
    const u = await one(
      'SELECT *,locked_until>now() AS locked FROM users WHERE employee_id=$1 FOR UPDATE',
      [employee_id],
      db,
    )
    if (!u || !u.is_active) return null
    if (u.locked) return 'locked'
    if (!(await bcrypt.compare(password, u.password_hash))) {
      const failed = u.failed_attempts + 1
      await db.query(
        `UPDATE users SET failed_attempts=$1,locked_until=CASE WHEN $2 THEN now()+interval '15 minutes' END WHERE user_id=$3`,
        [failed % 5, failed >= 5, u.user_id],
      )
      return failed >= 5 ? 'locked' : null
    }
    await db.query('UPDATE users SET failed_attempts=0,locked_until=NULL WHERE user_id=$1', [u.user_id])
    return one(userSQL + ' WHERE u.user_id=$1', [u.user_id], db)
  })
  check(result !== 'locked', 429, 'После пяти ошибок вход заблокирован на 15 минут')
  check(result, 401, 'Неверный ID сотрудника или пароль')
  check(!result.expired, 403, 'Истёк срок пароля. Обратитесь к администратору.')
  const token = jwt.sign({ version: result.session_version }, secret, {
    subject: String(result.user_id),
    expiresIn: '2h',
    issuer: 'rvb-kro',
    algorithm: 'HS256',
  })
  res.cookie(cookie(req), token, { ...attrs, secure: req.secure, maxAge: 7200000 }).json(result)
}
export async function auth(req, res, next) {
  let token
  try {
    token = jwt.verify(req.cookies[cookie(req)], secret, { algorithms: ['HS256'], issuer: 'rvb-kro' })
  } catch {
    check(false, 401, 'Войдите в систему')
  }
  const user = await one(userSQL + ' WHERE u.user_id=$1', [token.sub])
  check(
    user?.is_active && !user.expired && user.session_version === token.version,
    401,
    'Сеанс завершён. Войдите снова.',
  )
  req.user = user
  next()
}
export function allow(...roles) {
  return (req, res, next) => {
    check(roles.includes(req.user.role_code), 403, 'Недостаточно прав для этой операции')
    next()
  }
}
export async function logout(req, res) {
  await pool.query('UPDATE users SET session_version=session_version+1 WHERE user_id=$1', [req.user.user_id])
  res.clearCookie(cookie(req), { ...attrs, secure: req.secure }).sendStatus(204)
}
