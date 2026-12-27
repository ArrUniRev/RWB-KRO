import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runMatchingEngine } from '../server/matchingEngine.js'

const data = JSON.parse(readFileSync(new URL('../db/fixture.json', import.meta.url)))
const inc = { ...data.incidents[0], parent_sc_id: 1 }
const requests = data.lost_requests.map((r) => ({
  ...r,
  ...data.logistics_nodes.find((n) => n.node_id === r.pvz_node_id),
}))
test('№ 501, 504, 503 и 502. Баллы совпадают с протоколом HTML', () => {
  assert.deepEqual(
    runMatchingEngine(inc, requests).map((x) => [x.request_id, x.total, x.sRoute, x.sPvz, x.sTime, x.sText]),
    [
      [501, 100, 45, 25, 15, 15],
      [504, 73, 45, 13, 15, 0],
      [503, 41, 0, 25, 8, 8],
      [502, 28, 0, 13, 15, 0],
    ],
  )
})
test('Открытые заявки в пределах 7 суток, включая границу, только свой СЦ', () => {
  const list = [0, 7, 8, 0, 0].map((days, i) => ({
    ...requests[0],
    request_id: i + 1,
    status: i === 3 ? 'MATCHED' : 'OPEN',
    parent_sc_id: i === 4 ? 2 : 1,
    created_at: new Date(Date.parse(inc.created_at) + days * 86400000),
  }))
  assert.deepEqual(
    runMatchingEngine(inc, list).map((x) => x.request_id),
    [1, 2],
  )
})
test('Нет номера рейса и описания. Пустые признаки баллов не дают', () => {
  const card = { ...inc, extra_attributes: {}, route_number: '' }
  const [match] = runMatchingEngine(card, [{ ...requests[0], route_number: '' }])
  assert.equal(match.total, 40)
})
test('В выдаче не больше 10 заявок из 10 000', () => {
  const list = Array.from({ length: 10000 }, (_, i) => ({ ...requests[i % 4], request_id: i }))
  const result = runMatchingEngine(inc, list)
  assert.equal(result.length, 10)
  assert.ok(result.every((x) => x.total === 100))
})
