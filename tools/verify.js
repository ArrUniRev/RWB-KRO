import './setup.js'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { strict as assert } from 'node:assert'

const project = 'rvb-check-' + randomBytes(8).toString('hex')
const env = { ...process.env, RVB_TEST: 'yes', RVB_PORT: '18447', RVB_HTTP_PORT: '18087' }
function run(command, ...args) {
  const p = spawnSync(command, args, { stdio: 'inherit', env })
  if (p.error) throw p.error
  if (p.status !== 0) throw Error('Ошибка запуска ' + [command, ...args].join(' '))
}
const compose = (...args) => run('docker', 'compose', '-f', 'compose.yaml', '-p', project, ...args)
const start = (mode) => compose('up', '-d', mode, '--wait', '--wait-timeout', '120')
const node = (...args) => run(process.execPath, ...args)
console.log('Изолированная проверка', project)
assert.match(project, /^rvb-check-[a-f0-9]{16}$/)
node('--test', 'tests/matching.test.js')
try {
  start('--build')
  compose('exec', '-T', 'app', 'node', '--test', 'tests/integration.js')
  // Контейнеры заменяются, именованные тома сохраняются.
  compose('down')
  start('--no-build')
  compose('exec', '-T', 'app', 'node', 'tests/persistence.js')
  if (!process.argv.includes('--api-only')) {
    // Сценарий в браузере начинается с исходного набора.
    compose('down', '--volumes')
    start('--no-build')
    node('tests/browser.js')
  }
} finally {
  compose('down', '--volumes')
  spawnSync('docker', ['image', 'rm', project + '-app'], { env, stdio: 'ignore' })
}
console.log('Проверка завершена. Рабочие данные стенда не изменены.')
