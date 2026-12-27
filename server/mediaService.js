import {
  S3Client,
  HeadBucketCommand,
  CreateBucketCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import multer from 'multer'
import { check, one, rows, pool } from './dbRepository.js'

const bucket = 'rvb-media'
const limit = 5 * 1024 * 1024
sharp.cache(false)
sharp.concurrency(1)
const store = new S3Client({
  endpoint: 'http://' + (process.env.MINIO_ENDPOINT || 'storage') + ':9000',
  region: 'us-east-1',
  forcePathStyle: true,
  credentials: { accessKeyId: process.env.MINIO_USER, secretAccessKey: process.env.MINIO_PASSWORD },
})
export async function storageReady() {
  try {
    await store.send(new HeadBucketCommand({ Bucket: bucket }))
    return true
  } catch (err) {
    if (err.$metadata?.httpStatusCode === 404) return false
    throw err
  }
}
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: limit + 1, files: 5, fields: 12, fieldSize: 4096 },
}).array('photos', 5)
export async function initStore() {
  if (!(await storageReady())) await store.send(new CreateBucketCommand({ Bucket: bucket }))
}
export async function normalize(file) {
  check(file.size <= limit, 413, 'Загрузите файл размером до 5 МБ')
  const type = file.mimetype
  const format = { 'image/jpeg': 'jpeg', 'image/png': 'png' }[type]
  check(format, 415, 'Загрузите фотографию JPEG или PNG')
  try {
    const image = sharp(file.buffer, { limitInputPixels: 16000000, failOn: 'error' })
    const meta = await image.metadata()
    check(meta.format === format && (meta.pages || 1) === 1, 415, 'Формат файла не совпал с его содержимым')
    const body = await image
      .rotate()
      .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
      .toFormat(format)
      .toBuffer()
    check(body.length <= limit, 413, 'Размер фотографии после обработки превышает 5 МБ')
    return { body, type }
  } catch (e) {
    if (e.status) throw e
    check(false, 415, 'Не удалось прочитать фотографию')
  }
}
export async function put(body, key, type) {
  await store.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: type }))
}
export async function attach(db, images, owner, saved) {
  for (const { body, type } of images) {
    const key =
      (owner.request_id ? 'pvz' : 'kro') + '/' + randomUUID() + (type === 'image/jpeg' ? '.jpg' : '.png')
    await put(body, key, type)
    saved.push(key)
    await db.query(
      'INSERT INTO media_files(incident_id,request_id,s3_key,mime_type,size_bytes) VALUES ($1,$2,$3,$4,$5)',
      [owner.incident_id, owner.request_id, key, type, body.length],
    )
  }
}
export async function removeObjects(keys) {
  for (const key of keys) await store.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
}
export async function cleanExpired() {
  const old = await rows(
    "SELECT media_id,s3_key FROM media_files WHERE uploaded_at < now() - interval '1 year'",
  )
  for (const item of old) {
    await removeObjects([item.s3_key])
    await pool.query('DELETE FROM media_files WHERE media_id=$1', [item.media_id])
  }
}
export async function download(req, res) {
  const u = req.user
  const m = await one(
    `SELECT m.* FROM media_files m LEFT JOIN incidents i USING(incident_id)
 LEFT JOIN lost_requests r USING(request_id) JOIN logistics_nodes n ON n.node_id=coalesce(i.node_id,r.pvz_node_id)
 WHERE media_id=$1 AND n.parent_sc_id=$2 AND ($3='KRO' OR ($3='PVZ' AND r.pvz_node_id=$4) OR i.created_by=$5)
 AND m.uploaded_at>=now()-interval '1 year'`,
    [req.params.id, u.parent_sc_id, u.role_code, u.node_id, u.user_id],
  )
  check(m, 404, 'Фотография недоступна')
  const { Body: stream } = await store.send(new GetObjectCommand({ Bucket: bucket, Key: m.s3_key }))
  res.type(m.mime_type)
  stream.on('error', () => res.destroy()).pipe(res)
}
