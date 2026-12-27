import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

if (process.env.RVB_TEST !== 'yes' || !process.env.RVB_HTTP_PORT || process.env.RVB_HTTP_PORT === '8087')
  throw Error('Запускайте через npm run verify. Сценарий изменяет только тестовый стенд.')
const target = 'http://127.0.0.1:' + Number(process.env.RVB_HTTP_PORT)
const folder = 'output/playwright'
await mkdir(folder, { recursive: true })
const browser = await chromium.launch({ channel: process.env.RVB_BROWSER || 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1366, height: 900 }, locale: 'ru-RU' })
page.setDefaultTimeout(7500)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('response', (r) => {
  if (r.status() >= 500) errors.push(r.status() + ' ' + r.url())
})
const button = (name) => page.getByRole('button', { name })
const click = (name) => button(name).first().click()
const text = (s) => page.getByText(s, { exact: false }).first().waitFor()
const shot = async (n) => {
  await page.locator('img').evaluateAll((imgs) => Promise.all(imgs.map((img) => img.decode())))
  await page.screenshot({ path: path.join(folder, n + '.png'), fullPage: true })
  console.log('OK ' + n)
}
try {
  await page.goto(target)
  await text('Быстрый вход')
  await shot('01-login')
  await click('Войти в систему')
  await text('OBZ-SC04-261225-000018')
  const tare = page.locator('#reg-tare-scan')
  await tare.fill('INCORRECT')
  await click('Зарегистрировать')
  await text('Проверьте код тары.')
  // Намеренно задерживаем список, чтобы исключить печать предыдущей этикетки при медленном ответе.
  let resumeList
  const listBlocked = new Promise((resolve) => {
    resumeList = resolve
  })
  const holdList = async (route) => {
    if (route.request().method() === 'GET') await listBlocked
    await route.continue()
  }
  await page.route('**/api/incidents', holdList)
  await tare.fill('TARA-SC04-012')
  await click('Зарегистрировать')
  await text('Регистрация выполнена')
  assert.match(await page.locator('.label-code').innerText(), /^OBZ-SC04-\d{6}-000021$/)
  const barcode = await page.locator('.label-code').innerText()
  assert.equal(await page.locator('.label-box svg').getAttribute('aria-label'), 'Штрихкод ' + barcode)
  resumeList()
  await page.getByRole('button', { name: barcode }).waitFor()
  await page.unroute('**/api/incidents', holdList)
  await shot('02-register')
  await page.pdf({ path: path.join(folder, 'label.pdf'), preferCSSPageSize: true, printBackground: true })
  await click(/^Склад$/)
  await text('Сотрудник склада')
  await page.locator('select[name=area_code]').selectOption('STOCK')
  await shot('03-stock')
  await click(/^ПВЗ$/)
  await text('Заявка № 501')
  await shot('04-pvz')
  await click(/^КРО$/)
  await text('100 из 100')
  await shot('05-kro')
  await click('Тест ошибки префикса')
  await text('Нужен временный код')
  assert.ok((await page.locator('.queue-item.selected').innerText()).includes('000018'))
  await shot('06-scan-error')
  await page.locator('#kro-scan-input').fill('OBZ-SC04-261225-999999')
  await click('Найти и запустить')
  await text('Карточка с таким кодом не найдена')
  assert.ok((await page.locator('.queue-item.selected').innerText()).includes('000018'))
  assert.ok(await button('Выбрать заявку № 501').isDisabled())
  await click('OBZ-SC04-261225-000018')
  await click('Выбрать заявку № 501')
  await text('Акт идентификации')
  await shot('07-dok4')
  await click('Подтвердить ДОК-4')
  await text('Разбор завершён')
  await page.locator('.label-code').filter({ hasText: 'WB-5000000018' }).waitFor()
  await page.pdf({
    path: path.join(folder, 'label-dok4.pdf'),
    preferCSSPageSize: true,
    printBackground: true,
  })
  const download = page.waitForEvent('download')
  await page.getByText('Скачать акт PDF').click()
  await (await download).saveAs(path.join(folder, 'act.pdf'))
  await click('OBZ-SC04-261225-000020')
  await text('Чехол силиконовый')
  await page.locator('.queue-item.selected').filter({ hasText: '000020' }).waitFor()
  await click('Нет совпадения')
  await click('Закрыть актом ДОК-5')
  await text('Подтвердите закрытие')
  await page.locator('#dok5-confirm').check()
  await shot('08-dok5')
  await click('Закрыть актом ДОК-5')
  await text('Разбор завершён • ДОК-5')
  await click(/^Руководитель$/)
  await text('60 %')
  await text('15 мин')
  await shot('09-report')
  for (const [name, file] of [
    ['Экспорт CSV', 'report.csv'],
    ['Отчёт PDF', 'report.pdf'],
  ]) {
    const d = page.waitForEvent('download')
    await page.getByText(name).click()
    await (await d).saveAs(path.join(folder, file))
  }
  await click(/^Админ$/)
  await text('Журнал операций')
  await page.getByLabel('Фильтр журнала').fill('000018')
  await click('Найти')
  await page.locator('tbody').getByText('000020', { exact: false }).first().waitFor({ state: 'hidden' })
  await text('IDENTIFIED')
  await shot('10-audit')
  await click('Пользователи и роли')
  await text('EMP-315092')
  await click('Справочники НСИ')
  await text('TARA-SC04-014')
  await click(/^КРО$/)
  await text('OBZ-SC04-261225-000019')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.queue-item.selected').waitFor()
  await shot('11-mobile')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await click('Выход')
  await text('Быстрый вход')
  assert.deepEqual(errors, [])
  await writeFile(
    path.join(folder, 'results.json'),
    JSON.stringify({ browser: browser.version(), ok: true, errors }),
  )
} catch (e) {
  await page.screenshot({ path: path.join(folder, 'failed.png'), fullPage: true })
  console.error(errors, (await page.locator('body').innerText()).slice(0, 800))
  throw e
} finally {
  await browser.close()
}
