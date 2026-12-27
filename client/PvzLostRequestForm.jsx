import React, { useState } from 'react'
import { api, Field, Card, ErrorBox, Files, formData, Photos, useList } from './ui'
export function PvzLostRequestForm({ user }) {
  const [revision, set] = useState(0),
    [error, fail] = useState(''),
    [notice, announce] = useState(''),
    [busy, wait] = useState(false)
  const list = useList('/requests', revision)
  async function submit(e) {
    e.preventDefault()
    const form = e.currentTarget
    wait(true)
    fail('')
    announce('')
    try {
      const r = await api('/requests', formData(form))
      form.reset()
      set((x) => x + 1)
      announce('Создана заявка № ' + r.request_id)
    } catch (e) {
      fail(e.message)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="grid-2">
      <Card title="Заявка о расхождении на ПВЗ" sub={user.node_code + ' • ДОК-1'}>
        <ErrorBox text={error || list.error} />
        {notice && (
          <div role="status" className="banner banner-success">
            {notice}
          </div>
        )}
        <form onSubmit={submit}>
          <div className="form-row">
            <Field label="Номер рейса">
              <input name="route_number" defaultValue="R-88412" required />
            </Field>
            <Field label="ID клиента">
              <input name="client_id" defaultValue="CL-9077410" pattern="CL-[0-9]{7}" required />
            </Field>
          </div>
          <Field label="Ожидаемый артикул (SKU)">
            <input name="expected_sku" defaultValue="249105882" pattern="[0-9]{1,32}" required />
          </Field>
          <Field label="Описание недостачи">
            <textarea
              name="description"
              maxLength="1200"
              rows="4"
              required
              defaultValue="Недостача при приёмке короба. Куртка демисезонная бежевая размер L"
            />
          </Field>
          <Files />
          <button disabled={busy} className="btn btn-primary wide">
            Отправить заявку в КРО
          </button>
        </form>
      </Card>
      <Card title="Открытые заявки о недостаче" sub={user.node_code}>
        {list.data
          ?.filter((r) => r.status === 'OPEN')
          .map((r) => (
            <article key={r.request_id} className="cand-card">
              <strong>
                Заявка № {r.request_id} • {r.route_number}
              </strong>
              <p>{r.description}</p>
              <small>SKU {r.expected_sku}</small>
              <Photos ids={r.photos} />
            </article>
          ))}
        {!list.data?.some((r) => r.status === 'OPEN') && <p>Открытых заявок нет.</p>}
      </Card>
    </div>
  )
}
