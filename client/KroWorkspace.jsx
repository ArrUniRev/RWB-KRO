import React, { useEffect, useRef, useState } from 'react'
import { api, Field, Card, ErrorBox, Label, Photos, Status, stamp } from './ui'

function Confirm({ inc, request, close, complete }) {
  const ref = useRef(null)
  const [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const found = !!request
  const duration =
    found && inc.incident_id === 18 && request.request_id === 501
      ? 6
      : !found && inc.incident_id === 20
        ? 18
        : ''
  useEffect(() => {
    ref.current.showModal()
  }, [])
  async function submit(e) {
    e.preventDefault()
    const b = Object.fromEntries(new FormData(e.currentTarget))
    if (!found && !b.confirmed) {
      fail('Подтвердите закрытие без идентификации')
      return
    }
    wait(true)
    fail('')
    try {
      const act = await api('/incidents/' + inc.incident_id + '/resolve', {
        confirmed: true,
        act_type: found ? 'DOK-4' : 'DOK-5',
        request_id: request?.request_id,
        reason: b.reason,
        duration_min: Number(b.duration_min),
      })
      complete(act)
    } catch (e) {
      fail(e.message)
    } finally {
      wait(false)
    }
  }
  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby="modal-heading"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <div className="card-header">
        <h2 className="card-title" id="modal-heading">
          {found ? 'Акт идентификации (ДОК-4)' : 'Акт о неидентифицированном товаре (ДОК-5)'}
        </h2>
      </div>
      <div className={'banner ' + (found ? 'banner-success' : 'banner-danger')}>
        {inc.temp_barcode} •{' '}
        {found ? 'Заявка № ' + request.request_id : 'Разбор будет закрыт без установления артикула'}
      </div>
      <form onSubmit={submit}>
        {found ? (
          <>
            <Field label="Восстановленный артикул">
              <input readOnly value={request.expected_sku} />
            </Field>
            <Label
              inc={inc}
              act={{
                new_barcode: 'WB-' + (5000000000 + inc.incident_id),
                restored_sku: request.expected_sku,
                closed_at: new Date(),
              }}
              preview
            />
          </>
        ) : (
          <Field label="Причина">
            <select name="reason">
              <option>Нет совпадения с заявками ПВЗ</option>
              <option>Отсутствуют опознавательные признаки товара</option>
              <option>Истёк срок хранения в зоне КРО</option>
            </select>
          </Field>
        )}
        <Field label="Время разбора, мин">
          <input
            name="duration_min"
            type="number"
            step=".01"
            min="0"
            max="99999"
            required
            defaultValue={duration}
          />
        </Field>
        {duration !== '' && (
          <div className="note">Значение из контрольного примера ВКР. Его можно изменить.</div>
        )}
        {!found && (
          <label className="confirm">
            <input type="checkbox" name="confirmed" id="dok5-confirm" />
            Подтверждаю закрытие без идентификации
          </label>
        )}
        <ErrorBox text={error} />
        <div className="modal-footer">
          <button type="button" className="btn btn-outline" onClick={close} disabled={busy}>
            Отмена
          </button>
          <button className={'btn ' + (found ? 'btn-success' : 'btn-danger')} disabled={busy}>
            {found ? 'Подтвердить ДОК-4' : 'Закрыть актом ДОК-5'}
          </button>
        </div>
      </form>
    </dialog>
  )
}

export function KroWorkspace() {
  const [queue, setQueue] = useState([]),
    [card, setCard] = useState(null),
    [scan, setScan] = useState(''),
    [error, fail] = useState(''),
    [decision, decide] = useState(null),
    [busy, wait] = useState(false)
  const lock = useRef(false)
  const canResolve = !busy && !error && card && scan.trim().toUpperCase() === card.temp_barcode
  async function open(code) {
    if (lock.current) return
    lock.current = true
    wait(true)
    fail('')
    setScan(code)
    try {
      const item = await api('/scan', { barcode: code })
      setCard(item)
    } catch (e) {
      fail(e.message)
    } finally {
      lock.current = false
      wait(false)
    }
  }
  async function refresh(initial = false) {
    try {
      const items = await api('/incidents')
      items.sort((a, b) => a.incident_id - b.incident_id)
      setQueue(items)
      if (initial && items.length) open(items[0].temp_barcode)
    } catch (e) {
      fail(e.message)
    }
  }
  useEffect(() => {
    refresh(true)
  }, [])
  function complete(act) {
    decide(null)
    setCard({
      ...card,
      act,
      candidates: [],
      status: act.act_type === 'DOK-4' ? 'IDENTIFIED' : 'UNIDENTIFIED',
    })
    open(card.temp_barcode)
    refresh()
  }
  return (
    <>
      <Card>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            open(scan)
          }}
          className="actions"
        >
          <input
            id="kro-scan-input"
            className="mono"
            aria-label="Временный ШК"
            value={scan}
            onChange={(e) => setScan(e.target.value)}
            placeholder="Отсканируйте временный штрихкод"
            required
          />
          <button className="btn btn-primary" disabled={busy}>
            Найти и запустить автоподбор
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={busy}
            onClick={() => open('WB-9991122')}
          >
            Тест ошибки префикса
          </button>
        </form>
        <ErrorBox text={error} />
        {!busy && card && !canResolve && (
          <p className="note">
            На экране осталась карточка {card.temp_barcode}. Для оформления акта выберите её заново или
            найдите товар по коду.
          </p>
        )}
      </Card>
      <div className="grid-2">
        <div>
          <Card
            title="Очередь на разбор в КРО"
            right={
              <button className="btn btn-outline btn-sm" onClick={() => refresh()}>
                Обновить · {queue.length}
              </button>
            }
          >
            <div className="kro-queue">
              {queue.map((i) => (
                <button
                  key={i.incident_id}
                  disabled={busy}
                  className={'queue-item ' + (i.incident_id === card?.incident_id ? 'selected' : '')}
                  onClick={() => open(i.temp_barcode)}
                >
                  <div className="line">
                    <strong className="mono">{i.temp_barcode}</strong>
                    <Status value={i.status} />
                  </div>
                  <small>{i.extra_attributes.description || 'Без описания'}</small>
                  <small>
                    {i.area_code} • {i.box_number || '—'} • {i.route_number || '—'}
                  </small>
                </button>
              ))}
            </div>
            {!queue.length && <p>В очереди нет товаров. Закрытую карточку можно открыть по коду.</p>}
          </Card>
          {card && (
            <Card
              title="Карточка инцидента и лента истории ШК"
              sub={card.temp_barcode}
              right={<Status value={card.status} />}
            >
              <p>{card.extra_attributes.description}</p>
              <p className="note">
                {card.tare_barcode} • {card.area_code} • {card.workstation_code} •{' '}
                {card.pvz_hint || 'ПВЗ неизвестен'}
              </p>
              <Photos ids={card.photos} />
              <ol className="timeline">
                {card.history.map((e) => (
                  <li key={e.event_id}>
                    <b>{e.event_type}</b> • {stamp(e.event_time)} • {e.employee_id}
                    <div>{e.comment}</div>
                  </li>
                ))}
              </ol>
            </Card>
          )}
        </div>
        {card &&
          (card.act ? (
            <Card
              title={'Разбор завершён • ' + card.act.act_type.replace('DOK', 'ДОК')}
              sub={card.temp_barcode}
            >
              <p role="status">
                Акт № {card.act.act_id} • {stamp(card.act.closed_at)}
              </p>
              <p>{card.act.reason}</p>
              {card.act.new_barcode && <Label inc={card} act={card.act} />}
              <a href={'/api/acts/' + card.act.act_id + '.pdf'} className="btn btn-primary">
                Скачать акт PDF
              </a>
            </Card>
          ) : (
            <Card title="Наиболее вероятные совпадения" sub="До десяти открытых заявок • период ±7 суток">
              {card.candidates.map((c, i) => (
                <article className={'cand-card ' + (i === 0 ? 'top' : '')} key={c.request_id}>
                  <div className="line">
                    <strong>
                      Заявка № {c.request_id} • {c.node_code}
                    </strong>
                    <span className={'score-pill ' + (c.total >= 80 ? '' : c.total >= 50 ? 'mid' : 'low')}>
                      {c.total} из 100
                    </span>
                  </div>
                  <p className="note">
                    {c.route_number} • SKU {c.expected_sku} • {stamp(c.created_at)}
                  </p>
                  <p>{c.description}</p>
                  <Photos ids={c.photos} />
                  <div className="breakdown">
                    {[
                      ['Рейс', c.sRoute],
                      ['ПВЗ', c.sPvz],
                      ['Время', c.sTime],
                      ['Описание', c.sText],
                    ].map(([k, v]) => (
                      <span key={k} className={v ? 'hit' : ''}>
                        {k} +{v}
                      </span>
                    ))}
                  </div>
                  <button
                    className="btn btn-success btn-sm"
                    disabled={!canResolve}
                    onClick={() => decide({ request: c })}
                  >
                    Выбрать заявку № {c.request_id} · ДОК-4
                  </button>
                </article>
              ))}
              {!card.candidates.length && <p>Подходящих заявок нет.</p>}
              <button className="btn btn-danger wide" disabled={!canResolve} onClick={() => decide({})}>
                Нет совпадения · ДОК-5
              </button>
            </Card>
          ))}
      </div>
      {decision && (
        <Confirm inc={card} request={decision.request} close={() => decide(null)} complete={complete} />
      )}
    </>
  )
}
