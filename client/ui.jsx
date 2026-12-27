import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import JsBarcode from 'jsbarcode'
export const api = async (path, body, method = body ? 'POST' : 'GET', headers = {}) => {
  const multi = body instanceof FormData
  const response = await fetch('/api' + path, {
    method,
    headers: { 'X-RVB': '1', ...(!multi && body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: multi ? body : JSON.stringify(body),
  })
  if (response.status === 204) return
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    if (response.status === 401 && !['/login', '/me'].includes(path))
      window.dispatchEvent(new Event('expired'))
    throw Object.assign(new Error(data.message || 'Запрос не выполнен. Проверьте соединение и повторите.'), {
      status: response.status,
    })
  }
  return data
}
export function useList(path, revision = 0) {
  const [state, set] = useState({})
  useEffect(() => {
    let active = true
    api(path)
      .then((data) => {
        if (active) set({ data })
      })
      .catch((e) => {
        if (active) set({ error: e.message })
      })
    return () => {
      active = false
    }
  }, [path, revision])
  return state
}
export function Card({ title, sub, right, children, variant = '' }) {
  return (
    <section className={'card ' + variant}>
      {title && (
        <div className="card-header">
          <div>
            <h2 className="card-title">{title}</h2>
            {sub && <div className="card-sub">{sub}</div>}
          </div>
          {right}
        </div>
      )}
      {children}
    </section>
  )
}
export function Field({ label, children }) {
  return (
    <label className="form-group">
      <span className="form-label">{label}</span>
      {children}
    </label>
  )
}
export function ErrorBox({ text }) {
  return text ? (
    <div className="banner banner-danger" role="alert">
      {text}
    </div>
  ) : null
}
export const stamp = (v) =>
  new Date(v).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short' })
export function Table({ cols, rows, empty = 'Записей пока нет' }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length ? (
            rows.map((r, i) => (
              <tr key={i}>
                {r.map((v, k) => (
                  <td key={k}>{v}</td>
                ))}
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={cols.length}>{empty}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
export function Photos({ ids }) {
  return (
    <div className="photos">
      {ids?.map((id) => (
        <a key={id} href={'/api/media/' + id} target="_blank" rel="noreferrer">
          <img className="photo-thumb" alt={'Снимок товара № ' + id} src={'/api/media/' + id} />
        </a>
      ))}
    </div>
  )
}
export function Files() {
  return (
    <Field label="Снимки товара · до 5 JPEG или PNG по 5 МБ">
      <input
        name="photos"
        type="file"
        accept="image/jpeg,image/png"
        multiple
        onChange={(e) => {
          const fs = Array.from(e.target.files)
          e.target.setCustomValidity(
            fs.length > 5 || fs.some((f) => f.size > 5242880) ? 'Допускается до 5 фото по 5 МБ' : '',
          )
          e.target.reportValidity()
        }}
      />
    </Field>
  )
}
export function formData(form) {
  const values = new FormData(form)
  if (!values.get('photos')?.size) values.delete('photos')
  return values
}
export function Label({ inc, act, preview }) {
  const ref = useRef(null)
  const barcode = act?.new_barcode || inc.temp_barcode
  useLayoutEffect(() => {
    JsBarcode(ref.current, barcode, {
      format: 'CODE128',
      width: 2,
      height: 74,
      displayValue: false,
      margin: 12,
    })
  }, [barcode])
  return (
    <>
      <div className="label-box">
        <div className="label-top">
          <span>ООО «РВБ»</span>
          <span>{act ? 'ДОК-4' : 'ВРЕМЕННЫЙ ШК'}</span>
        </div>
        <svg ref={ref} aria-label={'Штрихкод ' + barcode}></svg>
        <div className="label-code">{barcode}</div>
        <div className="label-meta">
          <b>{inc.node_code || inc.temp_barcode.split('-')[1]}</b>
          <span>{inc.tare_barcode}</span>
          <span>{stamp(act?.closed_at || inc.created_at)}</span>
          <span>{act ? 'SKU ' + act.restored_sku : inc.workstation_code}</span>
        </div>
      </div>
      {!preview && (
        <button type="button" className="btn btn-outline print" onClick={() => window.print()}>
          Печать этикетки
        </button>
      )}
    </>
  )
}
export function Status({ value }) {
  const labels = {
    IN_KRO: 'На разборе КРО',
    IDENTIFIED: 'Идентифицирован',
    UNIDENTIFIED: 'Не идентифицирован',
    OPEN: 'Открыта',
    MATCHED: 'Совпадение',
    CLOSED: 'Закрыта',
    IN_TRANSIT: 'В пути',
  }
  return (
    <span
      className={
        'badge ' +
        ({
          IDENTIFIED: 'b-green',
          MATCHED: 'b-green',
          UNIDENTIFIED: 'b-red',
          IN_KRO: 'b-amber',
          OPEN: 'b-purple',
        }[value] || 'b-gray')
      }
    >
      {labels[value] || value}
    </span>
  )
}
