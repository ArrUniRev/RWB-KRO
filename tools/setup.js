import { randomBytes } from 'node:crypto'
import { writeFileSync, existsSync } from 'node:fs'

if (!existsSync('.env')) {
  const values = ['DB_OWNER_PASSWORD', 'DB_PASSWORD', 'MINIO_PASSWORD', 'JWT_SECRET']
  writeFileSync('.env', values.map((k) => k + '=' + randomBytes(30).toString('hex')).join('\n') + '\n', {
    flag: 'wx',
    mode: 0o600,
  })
  console.log('Созданы локальные ключи .env. Сохраните их вместе с данными стенда.')
} else console.log('Используется существующий .env')
