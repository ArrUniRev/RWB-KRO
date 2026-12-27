import React, { useState, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { api, ErrorBox } from './ui'
import { AuthModule, labels } from './AuthModule'
import { IncidentRegisterForm } from './IncidentRegisterForm'
import { KroWorkspace } from './KroWorkspace'
import { PvzLostRequestForm } from './PvzLostRequestForm'
import { ReportsAndAdminPanel } from './ReportsAndAdminPanel'
import './prototype.css'
import './app.css'
const titles = {
  register: 'Регистрация товара',
  pvz: 'Заявки ПВЗ',
  kro: 'АРМ разбора КРО',
  analytics: 'Аналитика СЦ',
  tares: 'Справочник тары СЦ',
  admin_audit: 'Журнал операций',
  admin_users: 'Пользователи и роли',
  admin_nsi: 'Справочники НСИ',
}
function AppShell() {
  const [accounts, setAccounts] = useState(null),
    [user, setUser] = useState(null),
    [tab, setTab] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  function enter(u) {
    setTab(u?.permissions.tabs[0] || '')
    setUser(u)
    setError('')
  }
  useEffect(() => {
    const expired = () => {
      enter(null)
      setError('Сеанс завершён. Войдите повторно.')
    }
    window.addEventListener('expired', expired)
    Promise.all([
      api('/profiles'),
      api('/status').then((s) => (s.authenticated ? api('/me').catch(() => null) : null)),
    ])
      .then(([profiles, me]) => {
        enter(me)
        setAccounts(profiles)
      })
      .catch(() => {
        setError('Не удалось подключиться к серверу')
        setAccounts([])
      })
    return () => window.removeEventListener('expired', expired)
  }, [])
  async function login(account) {
    setBusy(true)
    try {
      if (account) enter(await api('/login', account))
      else {
        await api('/logout', {})
        enter(null)
      }
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  if (accounts === null) return <div className="auth-wrap">Загрузка…</div>
  if (!user) return <AuthModule {...{ accounts, login, error, busy }} />
  const Page =
    { register: IncidentRegisterForm, pvz: PvzLostRequestForm, kro: KroWorkspace }[tab] ||
    ReportsAndAdminPanel
  return (
    <>
      <header className="topbar">
        <div className="brand">
          <div className="brand-badge">ООО «РВБ»</div>
          <div>
            <h1 className="brand-title">Модуль учёта обезличенных товаров</h1>
            <div className="brand-sub">
              {user.title} • {user.employee_id} • {user.node_code}
            </div>
          </div>
        </div>
        {accounts.length > 0 && (
          <div className="demo-bar">
            <span className="demo-label">Демо-роли</span>
            {accounts.map((a) => (
              <button
                key={a.role}
                disabled={busy}
                className={'role-chip ' + (user.employee_id === a.employee_id ? 'active' : '')}
                onClick={() => login(a)}
              >
                {{ KRO: 'КРО', ADMIN: 'Админ', PVZ: 'ПВЗ', MANAGER: 'Руководитель', WAREHOUSE: 'Склад' }[
                  a.role
                ] || labels[a.role]}
              </button>
            ))}
          </div>
        )}
        <button className="btn-logout" disabled={busy} onClick={() => login(null)}>
          Выход
        </button>
      </header>
      <main className="container">
        <nav className="nav-tabs">
          {user.permissions.tabs.map((t) => (
            <button key={t} className={'nav-tab ' + (t === tab ? 'active' : '')} onClick={() => setTab(t)}>
              {titles[t]}
            </button>
          ))}
        </nav>
        <ErrorBox text={error} />
        <Page key={user.user_id + '-' + tab} user={user} tab={tab} demo={accounts.length > 0} />
      </main>
    </>
  )
}
createRoot(document.getElementById('app')).render(<AppShell />)
