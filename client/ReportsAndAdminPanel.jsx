import React, { useState } from 'react'
import { Card, Table, ErrorBox, api, useList, stamp } from './ui'
const link = 'btn btn-outline btn-sm'
function Analytics() {
  const [period, choose] = useState('all'),
    [rev, reload] = useState(0)
  const query = '?period=' + period
  const { data: r, error } = useList('/report' + query, rev)
  if (error) return <ErrorBox text={error} />
  if (!r) return <p>Загрузка…</p>
  const total = r.groups.reduce((s, g) => s + g.count, 0)
  return (
    <>
      <div className="actions">
        <select className="tight" aria-label="Период" value={period} onChange={(e) => choose(e.target.value)}>
          <option value="all">За всё время</option>
          <option value="12h">Последние 12 часов</option>
          <option value="7d">7 дней</option>
          <option value="30d">30 дней</option>
        </select>
        <button className={link} onClick={() => reload(rev + 1)}>
          Обновить
        </button>
        <a className="btn btn-primary btn-sm" href={'/api/report.csv' + query}>
          Экспорт CSV
        </a>
        <a className={link} href={'/api/report.pdf' + query}>
          Отчёт PDF
        </a>
      </div>
      <div className="grid-4">
        {[
          ['Идентифицировано', r.identified, 'ДОК-4'],
          ['Не идентифицировано', r.unidentified, 'ДОК-5'],
          ['Доля идентификации', r.rate + ' %', 'Среди завершённых'],
          ['Время разбора', r.average + ' мин', 'Среднее по актам'],
        ].map(([l, v, k]) => (
          <section className="kpi-card" key={l}>
            <div className="kpi-label">{l}</div>
            <b className="kpi-val">{v}</b>
            <div className="note">{k}</div>
          </section>
        ))}
      </div>
      <Card
        title="Распределение инцидентов по участкам обнаружения"
        right={<span className="badge b-amber">В очереди сейчас · {r.waiting}</span>}
      >
        {r.groups.map((g) => (
          <div key={g.area_code} className="bar-row">
            <div className="bar-head">
              <b>{g.area_code}</b>
              <span>
                {g.count} из {total}
              </span>
            </div>
            <div className="bar-track">
              <div className="bar-fill" style={{ width: (100 * g.count) / total + '%' }} />
            </div>
          </div>
        ))}
        {!total && <p>За период новых карточек нет.</p>}
      </Card>
      <Card
        title="Реестр закрытых актов"
        sub="Московское время · в учебный набор включены контрольные длительности"
      >
        <Table
          cols={['Акт', 'Тип', 'Временный ШК', 'SKU', 'Новый ШК', 'Время', 'Закрытие', '']}
          rows={r.acts.map((a) => [
            a.act_id,
            a.act_type.replace('DOK', 'ДОК'),
            a.temp_barcode,
            a.restored_sku || '—',
            a.new_barcode || '—',
            a.duration_min + ' мин',
            stamp(a.closed_at),
            <a href={'/api/acts/' + a.act_id + '.pdf'}>PDF</a>,
          ])}
        />
      </Card>
    </>
  )
}
function Events() {
  const [q, set] = useState(''),
    [rev, refresh] = useState(0)
  const { data, error } = useList('/events?q=' + encodeURIComponent(q), rev)
  return (
    <Card title="Журнал операций" sub="Последние 300 событий центра • только чтение">
      <form
        className="actions"
        onSubmit={(e) => {
          e.preventDefault()
          set(e.target.elements.query.value)
          refresh(rev + 1)
        }}
      >
        <input
          name="query"
          placeholder="Код, ID сотрудника или событие"
          maxLength="80"
          aria-label="Фильтр журнала"
        />
        <button className={link}>Найти</button>
      </form>
      <ErrorBox text={error} />
      <Table
        cols={['Время', 'Временный ШК', 'Тара', 'Исполнитель', 'Событие', 'Комментарий']}
        rows={(data || []).map((e) => [
          stamp(e.event_time),
          e.temp_barcode,
          e.tare_barcode,
          e.employee_id,
          e.event_type,
          e.comment,
        ])}
      />
    </Card>
  )
}
function Users({ user }) {
  const [rev, refresh] = useState(0),
    [message, notify] = useState('')
  const { data, error } = useList('/users', rev)
  async function update(u, patch) {
    try {
      await api('/users/' + u.user_id, { is_active: u.is_active, role_id: u.role_id, ...patch }, 'PATCH')
      refresh(rev + 1)
      notify('Доступ обновлён. Предыдущий сеанс завершён.')
    } catch (e) {
      notify(e.message)
    }
  }
  return (
    <Card title="Пользователи и роли" sub="Права действуют в пределах узла">
      <ErrorBox text={error} />
      <p role="status">{message}</p>
      <Table
        cols={['Сотрудник', 'Узел', 'Роль', 'Доступ', 'Действие']}
        rows={(data?.users || []).map((u) => [
          u.employee_id,
          u.node_code,
          <select
            aria-label={'Роль ' + u.employee_id}
            disabled={u.user_id === user.user_id}
            value={u.role_id}
            onChange={(e) => update(u, { role_id: Number(e.target.value) })}
          >
            {data.roles
              .filter((r) => (r.role_code === 'PVZ') === (u.node_type === 'PVZ'))
              .map((r) => (
                <option key={r.role_id} value={r.role_id}>
                  {r.title}
                </option>
              ))}
          </select>,
          !u.is_active ? 'Отключён' : u.locked ? 'Временно заблокирован' : 'Активен',
          <button
            className={link}
            disabled={u.user_id === user.user_id}
            onClick={() => update(u, { is_active: u.locked || !u.is_active })}
          >
            {u.locked ? 'Разблокировать' : u.is_active ? 'Отключить' : 'Включить'}
          </button>,
        ])}
      />
    </Card>
  )
}
function Catalog({ user }) {
  const [rev, refresh] = useState(0),
    [message, notify] = useState('')
  const { data, error } = useList('/catalog', rev)
  async function update(body, id) {
    try {
      await api('/tares' + (id ? '/' + id : ''), body, id ? 'PATCH' : 'POST')
      refresh(rev + 1)
      notify('Справочник обновлён')
    } catch (e) {
      notify(e.message)
    }
  }
  return (
    <div className="grid-2">
      <Card title="Справочник проблемной тары">
        <form
          className="actions"
          onSubmit={(e) => {
            e.preventDefault()
            update({ tare_barcode: e.target.elements.code.value })
            e.target.reset()
          }}
        >
          <input
            aria-label="Код тары"
            name="code"
            placeholder={'TARA-' + user.sc + '-015'}
            required
            pattern="TARA-[A-Z0-9]{4}-[0-9]{3}"
          />
          <button className="btn btn-primary">Добавить</button>
        </form>
        <ErrorBox text={error} />
        <p role="status">{message}</p>
        <Table
          cols={['Тара', 'Состояние']}
          rows={(data?.tares || []).map((t) => [
            t.tare_barcode,
            <select
              aria-label={'Статус ' + t.tare_barcode}
              value={t.status}
              onChange={(e) => update({ status: e.target.value }, t.tare_id)}
            >
              <option value="OPEN">Открыта</option>
              <option value="IN_TRANSIT">В пути</option>
              <option value="CLOSED">Закрыта</option>
            </select>,
          ])}
        />
      </Card>
      <Card title="Логистические узлы">
        <Table cols={['Код', 'Наименование']} rows={(data?.nodes || []).map((n) => [n.node_code, n.name])} />
      </Card>
    </div>
  )
}
export function ReportsAndAdminPanel({ user, tab }) {
  if (tab === 'analytics') return <Analytics />
  if (tab === 'admin_audit') return <Events />
  if (tab === 'admin_users') return <Users user={user} />
  return <Catalog user={user} />
}
