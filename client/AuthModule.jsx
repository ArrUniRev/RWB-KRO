import React, { useState } from 'react'
import { Field, ErrorBox } from './ui'
export const labels = {
  REPACK: 'Переупаковка',
  WAREHOUSE: 'Склад / сортировка',
  PVZ: 'Оператор ПВЗ',
  KRO: 'Специалист КРО',
  MANAGER: 'Руководитель смены',
  ADMIN: 'Администратор',
}
export function AuthModule({ accounts, login, busy, error }) {
  const [employee, setEmployee] = useState(accounts[0]?.employee_id || '')
  const [password, setPassword] = useState(accounts[0]?.password || '')
  return (
    <main className="auth-wrap">
      <section className="auth-card">
        <div className="auth-logo">
          <div className="brand-badge">ООО «РВБ» • WMS</div>
          <h1>Модуль учёта обезличенных товаров</h1>
          <p>Вход по идентификатору сотрудника</p>
        </div>
        <ErrorBox text={error} />
        <form
          onSubmit={(e) => {
            e.preventDefault()
            login({ employee_id: employee, password })
          }}
        >
          <Field label="ID сотрудника">
            <input
              id="login-emp"
              value={employee}
              autoComplete="username"
              required
              onChange={(e) => setEmployee(e.target.value)}
            />
          </Field>
          <Field label="Пароль">
            <input
              id="login-pass"
              value={password}
              autoComplete="current-password"
              type="password"
              required
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <button className="btn btn-primary wide" disabled={busy}>
            Войти в систему
          </button>
        </form>
        {accounts.length > 0 && (
          <div className="profiles">
            <strong>Учебный стенд · быстрый вход</strong>
            <p>Выберите рабочее место для демонстрации.</p>
            <div className="demo-grid">
              {accounts.map((a, i) => (
                <button className="demo-btn" key={a.role} disabled={busy} onClick={() => login(a)}>
                  <strong>
                    {i + 1}. {labels[a.role]}
                  </strong>
                  <span>{a.employee_id}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>
    </main>
  )
}
