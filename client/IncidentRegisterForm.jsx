import React, { useState, useRef } from 'react'
import { api, Field, Card, ErrorBox, Table, Label, Files, formData, Status, useList } from './ui'
const areaNames = {
  REPACK: 'Переупаковка',
  SORT: 'Сортировка',
  STOCK: 'Адресное хранение',
  PVZ: 'Пункт выдачи заказов',
}
export function IncidentRegisterForm({ user }) {
  const [revision, reload] = useState(0),
    [chosen, select] = useState(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, announce] = useState('')
  const catalog = useList('/catalog', revision),
    list = useList('/incidents', revision)
  const pending = useRef(null)
  const repack = user.role_code === 'REPACK',
    pvz = user.role_code === 'PVZ'
  const areas = user.role_code === 'WAREHOUSE' ? ['SORT', 'STOCK'] : [user.role_code]
  const tares = catalog.data?.tares.filter((t) => t.status === 'OPEN') || []
  const all = list.data || []
  // Макет обновляется из ответа сервера до повторной загрузки списка.
  const printed = chosen || all.find((i) => i.incident_id === 18) || all[0]
  async function submit(e) {
    e.preventDefault()
    const form = e.currentTarget
    setError('')
    announce('')
    setBusy(true)
    try {
      if (!pending.current) {
        const body = formData(form)
        if (body.get('scan').trim()) body.set('tare_barcode', body.get('scan').trim())
        body.delete('scan')
        pending.current = { body, key: crypto.randomUUID() }
      }
      const { item, replay } = await api('/incidents', pending.current.body, 'POST', {
        'Idempotency-Key': pending.current.key,
      })
      pending.current = null
      form.reset()
      select(item)
      reload((x) => x + 1)
      announce((replay ? 'Найдена прежняя регистрация. ' : 'Регистрация выполнена. ') + item.temp_barcode)
    } catch (e) {
      if (e.status && e.status < 500) pending.current = null
      setError(
        pending.current ? 'Ответ не получен. Нажмите повторно для проверки прежней регистрации.' : e.message,
      )
    } finally {
      setBusy(false)
    }
  }
  async function move(i, tare_barcode) {
    try {
      await api('/incidents/' + i.incident_id + '/move', { tare_barcode })
      select({ ...i, tare_barcode })
      reload((x) => x + 1)
      setError('')
      announce('Новая тара для ' + i.temp_barcode + ' — ' + tare_barcode)
    } catch (e) {
      setError(e.message)
    }
  }
  return (
    <>
      <ErrorBox text={error || catalog.error || list.error} />
      {notice && (
        <div className="banner banner-success" role="status">
          {notice}
        </div>
      )}
      <div className="grid-2">
        <Card
          title="Быстрая регистрация обезличенного товара"
          sub={user.node_code + ' • ' + user.employee_id}
          right={<span className="badge b-purple">{user.title}</span>}
        >
          {repack ? (
            <div className="banner banner-purple">
              <div>
                <strong>Сведения об открытом коробе</strong>
                <br />
                Стол TBL-14 • Короб BOX-849201 • Рейс R-88412
              </div>
            </div>
          ) : (
            <div className="banner banner-info">Укажите короб и рейс, если они известны.</div>
          )}
          <form onSubmit={submit}>
            <fieldset disabled={busy || !!pending.current} style={{ border: 0, minWidth: 0 }}>
              <div className="form-row">
                <Field label="Участок обнаружения">
                  <select name="area_code">
                    {areas.map((a) => (
                      <option key={a} value={a}>
                        {a} — {areaNames[a]}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Открытая тара">
                  <select name="tare_barcode" required>
                    {tares.map((t) => (
                      <option key={t.tare_id}>{t.tare_barcode}</option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label="Скан штрихкода тары">
                <input
                  id="reg-tare-scan"
                  name="scan"
                  placeholder="Если поле пустое, используется выбранная тара"
                />
              </Field>
              <div className="form-row">
                <Field label="Номер короба">
                  <input
                    name="box_number"
                    defaultValue={repack ? 'BOX-849201' : ''}
                    required={repack}
                    maxLength="24"
                  />
                </Field>
                <Field label="Номер рейса">
                  <input name="route_number" defaultValue={repack ? 'R-88412' : ''} maxLength="24" />
                </Field>
              </div>
              <div className="form-row">
                <Field label="Рабочее место">
                  <input
                    name="workstation_code"
                    required
                    maxLength="16"
                    defaultValue={repack ? 'TBL-14' : pvz ? user.node_code : 'SQ-07'}
                  />
                </Field>
                <Field label="ПВЗ назначения">
                  <select
                    key={catalog.data ? 'ready' : 'wait'}
                    name="pvz_hint"
                    disabled={pvz}
                    defaultValue={pvz ? user.node_code : repack ? 'PVZ-1482' : ''}
                  >
                    <option value="">Неизвестен</option>
                    {catalog.data?.nodes
                      .filter((n) => n.node_type === 'PVZ')
                      .map((n) => (
                        <option key={n.node_id}>{n.node_code}</option>
                      ))}
                  </select>
                </Field>
              </div>
              <Field label="Приметы товара">
                <textarea
                  name="description"
                  rows="2"
                  maxLength="1200"
                  placeholder="Цвет, размер, состояние упаковки"
                />
              </Field>
              <Files />
            </fieldset>
            <button disabled={busy || !tares.length} className="btn btn-primary wide">
              {pending.current ? 'Повторить запрос' : 'Зарегистрировать и сформировать ШК'}
            </button>
            {!tares.length && catalog.data && <p>Попросите руководителя смены открыть тару.</p>}
          </form>
        </Card>
        <Card title="Макет термоэтикетки (58×40 мм)" sub="Временный код для отслеживания товара">
          {printed ? <Label inc={printed} /> : <p>Сначала зарегистрируйте товар.</p>}
        </Card>
      </div>
      <Card title="Последние регистрации узла" sub="Нажмите на номер для повторной печати">
        <Table
          cols={['Временный ШК', 'Участок', 'Короб', 'Тара', 'Статус']}
          rows={all.map((i) => [
            <button className="btn btn-outline btn-sm mono" onClick={() => select(i)}>
              {i.temp_barcode}
            </button>,
            i.area_code,
            i.box_number || '—',
            pvz || i.status !== 'IN_KRO' ? (
              i.tare_barcode
            ) : (
              <select
                aria-label={'Передать товар ' + i.incident_id}
                value={i.tare_barcode}
                onChange={(e) => move(i, e.target.value)}
              >
                <option>{i.tare_barcode}</option>
                {tares
                  .filter((t) => t.tare_id !== i.tare_id)
                  .map((t) => (
                    <option key={t.tare_id}>{t.tare_barcode}</option>
                  ))}
              </select>
            ),
            <Status value={i.status} />,
          ])}
        />
      </Card>
    </>
  )
}
