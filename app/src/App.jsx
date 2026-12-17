import { useEffect, useMemo, useState } from 'react'
import {
  CONTRACT, PERIODS, STATIONS, LANGS,
  suggestPeriod, findProduct, loadStations, loadConnections, toB2bStationId,
} from './data.js'
import { api, session, savedLogin, passwordManager, setUnauthorizedHandler, isNative } from './api.js'
import PdfView from './PdfView.jsx'
import { secureCreds } from './secureCreds.js'
import { offline, ticketKey } from './offline.js'
import { extractBarcode } from './barcode.js'
import { openPdf } from './pdfOpener.js'

const today = () => new Date().toISOString().slice(0, 10)
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }
const fmtDate = (s) => new Date(s + 'T12:00').toLocaleDateString('fr-BE', { weekday: 'short', day: 'numeric', month: 'short' })
const eur = (n) => (n == null ? '—' : n.toLocaleString('fr-BE', { style: 'currency', currency: 'EUR' }))
// N° de registre national : mémorisé sur cet appareil uniquement (localStorage), jamais dans l'historique.
const EID_KEY = 'poc.eid'
const eidStore = {
  all: () => { try { return JSON.parse(localStorage.getItem(EID_KEY)) || {} } catch { return {} } },
  get: (t) => eidStore.all()[travellerKey(t)] || '',
  set: (t, nrn) => { const a = eidStore.all(); if (nrn) a[travellerKey(t)] = nrn; else delete a[travellerKey(t)]; localStorage.setItem(EID_KEY, JSON.stringify(a)) },
}
const nrnDigits = (v) => String(v || '').replace(/\D/g, '')
const validNrn = (v) => {
  const d = nrnDigits(v)
  if (d.length !== 11) return false
  const key = Number(d.slice(9))
  return 97 - (Number(d.slice(0, 9)) % 97) === key || 97 - (Number('2' + d.slice(0, 9)) % 97) === key
}
const fmtNrn = (v) => { const d = nrnDigits(v); return d.length === 11 ? `${d.slice(0, 2)}.${d.slice(2, 4)}.${d.slice(4, 6)}-${d.slice(6, 9)}.${d.slice(9)}` : v }
const maskNrn = (v) => { const d = nrnDigits(v); return d.length === 11 ? `••.••.••-•••.${d.slice(9)}` : '' }
const travellerKey = (t) => `${t.lastName}|${t.firstName}|${t.email}`.toLowerCase()

function useStored(key, initial) {
  const [v, setV] = useState(() => {
    try { return JSON.parse(localStorage.getItem(key)) ?? initial } catch { return initial }
  })
  useEffect(() => { localStorage.setItem(key, JSON.stringify(v)) }, [key, v])
  return [v, setV]
}

const emptyDraft = () => ({
  from: '', to: '', date: today(), firstClass: false,
  period: suggestPeriod(today()), trainPlus: false, reduced: false,
  travellers: [], delivery: 'pdf', ref1: '', ref2: '',
})

export default function App() {
  const [tab, setTab] = useState('home')
  const [step, setStep] = useState(0) // 0 trajet, 1 voyageurs, 2 récap
  const [draft, setDraft] = useState(emptyDraft)
  const [history, setHistory] = useStored('poc.history.v2', [])
  const [toast, setToast] = useState(null)
  const [stationsSrc, setStationsSrc] = useState('local')
  const [user, setUser] = useState(() => session.get()?.user || null)
  const [loginFor, setLoginFor] = useState(null) // action à reprendre après connexion
  const [basketCount, setBasketCount] = useState(0)
  // App Android : identifiants chiffrés déverrouillés par le téléphone au démarrage. voir lock ci-dessous
  const [lock, setLock] = useState(null) // null | 'unlocking' | 'connecting' | 'locked'
  const unlock = async () => {
    setLock('unlocking')
    let c
    try { c = await secureCreds.load('Déverrouiller Billets Pro', 'Connexion au portail SNCB') } catch (e) {
      if (e.code === 'CANCELLED') return setLock('locked')
      setLock(null); flash(e.message); if (e.code !== 'NONE') setLoginFor(() => () => {})
      return
    }
    setLock('connecting')
    try { const r = await api.login(c.username, c.password); setUser(r.user); setLock(null) } catch (e) {
      setLock('locked')
      flash(e.status === 0 || e.status >= 500 ? 'Portail injoignable : vos billets gardés hors ligne restent disponibles.' : e.message)
    }
  }
  useEffect(() => {
    if (isNative()) secureCreds.status().then((st) => { if (st.saved) unlock() })
  }, [])
  useEffect(() => {
    const onCount = (e) => setBasketCount(e.detail)
    const onStale = () => api.basket().catch(() => {}) // relit le panier, ce qui renvoie basket:count
    window.addEventListener('basket:count', onCount); window.addEventListener('basket:stale', onStale)
    return () => { window.removeEventListener('basket:count', onCount); window.removeEventListener('basket:stale', onStale) }
  }, [])
  useEffect(() => {
    if (!user) return setBasketCount(0)
    api.basket().then((b) => setBasketCount(b.count)).catch(() => {})
  }, [user, tab])

  useEffect(() => {
    loadStations().then((n) => setStationsSrc(`iRail · ${n} gares`)).catch(() => setStationsSrc('local (iRail indisponible)'))
    setUnauthorizedHandler(() => { setUser(null); flash('Session expirée : reconnectez-vous.') })
    // Session gardée d'une visite précédente : on vérifie qu'elle est toujours valide côté BFF.
    if (session.get()) api.me().then((r) => setUser(r.user)).catch(() => {})
  }, [])

  const flash = (msg) => { setToast(msg); setTimeout(() => setToast(null), 4000) }

  // Exige une connexion avant de poursuivre (commande, carnet d'adresses, panier).
  const requireLogin = (then) => (user ? then() : setLoginFor(() => then))
  const openLogin = () => (lock === 'locked' ? unlock() : setLoginFor(() => () => {}))

  const startNew = (preset) => {
    const d = { ...emptyDraft(), ...(preset || {}) }
    d.date = today()
    d.period = preset?.period === 'offpeak' ? 'offpeak' : suggestPeriod(d.date)
    setDraft(d)
    const toSummary = preset && !preset.fromSearch
    if (toSummary) requireLogin(() => { setStep(2); setTab('buy') })
    else { setStep(0); setTab('buy') }
  }

  const ordered = (result) => {
    const key = `${draft.from}>${draft.to}`
    setHistory((h) => [
      { key, from: draft.from, to: draft.to, firstClass: draft.firstClass, period: draft.period, trainPlus: draft.trainPlus, reduced: draft.reduced, travellers: draft.travellers, delivery: draft.delivery },
      ...h.filter((x) => x.key !== key),
    ].slice(0, 5))
    flash(`${result.added.length} billet(s) ajouté(s) au panier${result.failed.length ? ` · ${result.failed.length} refusé(s)` : ''}`)
    setTab('basket')
    setStep(0)
  }

  // Se déconnecter oublie aussi les identifiants chiffrés de l'app Android.
  const [account, setAccount] = useState(false) // feuille « Mon compte »
  const logout = async () => { setAccount(false); await api.logout().catch(() => {}); await secureCreds.clear(); setLock(null); setUser(null); setTab('home') }

  return (
    <div className="app">
      <header className="top">
        {tab === 'buy' ? (
          <button className="back" onClick={() => (step === 0 ? setTab('home') : setStep(step - 1))} aria-label="Retour">‹</button>
        ) : (
          <button className={`icon-btn ${tab === 'basket' ? 'on' : ''}`} onClick={() => setTab('basket')} aria-label="Panier">
            <Icon name="cart" />{basketCount > 0 && <span className="badge">{basketCount}</span>}
          </button>
        )}
        <div className="title">{{ home: 'Billets Pro', buy: 'Acheter un billet', basket: 'Panier', tickets: 'Mes billets' }[tab]}</div>
        {user
          ? <button className="user-chip" onClick={() => setAccount(true)} aria-label={`Mon compte (${user.name})`}>{initials(user.name)} ▾</button>
          : <button className="user-chip" disabled={lock === 'unlocking' || lock === 'connecting'} onClick={openLogin}>{lock === 'unlocking' || lock === 'connecting' ? '…' : lock === 'locked' ? '🔒 Déverrouiller' : 'Connexion'}</button>}
      </header>

      <main className={tab === 'buy' ? 'no-nav' : ''}>
        {tab === 'home' && <Home user={user} stationsSrc={stationsSrc} history={history} onNew={startNew} onRebuy={startNew} onRemove={(key) => setHistory((hs) => hs.filter((x) => x.key !== key))} />}
        {tab === 'buy' && (
          <Buy draft={draft} setDraft={setDraft} step={step} setStep={setStep} onOrdered={ordered} onCancel={() => setTab('home')} requireLogin={requireLogin} user={user} />
        )}
        {tab === 'tickets' && <Tickets user={user} onRebuy={startNew} onLogin={openLogin} />}
        {tab === 'basket' && (user ? <Basket /> : <div className="page"><p className="muted">Connectez-vous pour voir votre panier.</p><button className="cta" onClick={openLogin}>Se connecter</button></div>)}
      </main>

      {toast && <div className="toast">{toast}</div>}

      {tab !== 'buy' && <nav className="tabs">
        <button className={tab === 'home' ? 'on' : ''} onClick={() => setTab('home')}><Icon name="home" />Accueil</button>
        <button className="fab" onClick={() => startNew()} aria-label="Acheter"><span>＋</span></button>
        <button className={tab === 'tickets' ? 'on' : ''} onClick={() => setTab('tickets')}><Icon name="ticket" />Billets</button>
      </nav>}

      {lock === 'unlocking' && <Blocking text="Déverrouillage…" />}
      {lock === 'connecting' && <Blocking text="Connexion au portail SNCB…" />}

      {account && user && (
        <div className="sheet-backdrop" onClick={() => setAccount(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <div className="account">
              <span className="avatar">{initials(user.name)}</span>
              <div>
                <b>{user.name}</b>
                {user.organisation && <div className="muted small">{user.organisation}</div>}
                {session.get()?.login && <div className="muted small">{session.get().login}</div>}
              </div>
            </div>
            <button className="cta big logout" onClick={logout}>Se déconnecter</button>
            {isNative() && <p className="muted small center">Vos identifiants enregistrés sur ce téléphone seront effacés : il faudra retaper le mot de passe à la prochaine connexion.</p>}
            <button className="ghost full" onClick={() => setAccount(false)}>Fermer</button>
          </div>
        </div>
      )}

      {loginFor && (
        <Login
          onCancel={() => setLoginFor(null)}
          onDone={(u) => { setUser(u); const then = loginFor; setLoginFor(null); then() }}
        />
      )}
    </div>
  )
}

const initials = (name) => (name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('')

/* ---------------- Connexion ---------------- */
function Login({ onCancel, onDone }) {
  const saved = savedLogin.get()
  const [username, setUsername] = useState(saved.username || '')
  const [password, setPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(!!saved.username)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [mode, setMode] = useState(null)
  const [lockInfo, setLockInfo] = useState({ available: false })
  const [useLock, setUseLock] = useState(true)
  useEffect(() => { secureCreds.status().then(setLockInfo) }, [])
  const checkServer = () => api.health().then((h) => setMode(h.mode)).catch(() => setMode('down'))
  useEffect(() => { checkServer() }, [])
  // Mot de passe enregistré dans le gestionnaire du navigateur / téléphone : on le propose dès l'ouverture.
  useEffect(() => {
    passwordManager.get(saved.username).then((c) => { if (c) { setUsername(c.id); setPassword(c.password) } })
  }, [])

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      const r = await api.login(username, password)
      if (isNative()) {
        if (lockInfo.available && useLock) await secureCreds.save(username, password).catch(() => {}); else await secureCreds.clear()
      } else if (mode !== 'mock') passwordManager.save(username, password)
      if (rememberMe) savedLogin.set({ username }); else savedLogin.clear()
      setPassword('')
      onDone(r.user)
    } catch (err) {
      setError(err.message)
    } finally { setBusy(false) }
  }

  return (
    <div className="sheet-backdrop" onClick={busy ? undefined : onCancel}>
      {busy && <Blocking text="Connexion au portail SNCB…" />}
      <form className="sheet" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="sheet-handle" />
        <div className="search-title">Connexion</div>
        <p className="muted small">Utilisez votre compte <b>Business Portal</b> pour commander sur le contrat de votre organisation.</p>
        {mode === 'down' && <p className="note err">Le serveur (BFF) ne répond pas.</p>}
        <label className="field"><span>Identifiant</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" required autoFocus={!username} />
        </label>
        <label className="field"><span>Mot de passe</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required autoFocus={!!username} />
        </label>
        <label className="toggle">
          <input type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} />
          <span className="small">Se souvenir de moi <span className="muted">(identifiant prérempli)</span></span>
        </label>
        {isNative() && (lockInfo.available ? (
          <label className="toggle">
            <input type="checkbox" checked={useLock} onChange={(e) => setUseLock(e.target.checked)} />
            <span className="small">Déverrouiller avec le téléphone <span className="muted">(empreinte, visage ou code ; identifiants chiffrés sur l'appareil)</span></span>
          </label>
        ) : <p className="muted small">Activez un verrouillage d'écran sur le téléphone pour ne plus retaper votre mot de passe.</p>)}
        {error && <p className="note err">{error}</p>}
        <button className="cta big" disabled={busy || !username || !password}>{busy ? 'Connexion…' : 'Se connecter'}</button>
        <button type="button" className="ghost full" onClick={onCancel}>Annuler</button>
        <p className="muted small center">{isNative()
          ? "Votre mot de passe est transmis uniquement au portail SNCB. S'il est gardé, il est chiffré par le téléphone et ne peut être lu qu'après votre déverrouillage."
          : "Votre mot de passe est transmis au portail SNCB. L'app ne l'enregistre pas : c'est votre gestionnaire de mots de passe (navigateur, téléphone) qui peut le garder."}</p>
      </form>
    </div>
  )
}

/* ---------------- Accueil ---------------- */
function Home({ user, stationsSrc, history, onNew, onRebuy, onRemove }) {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  return (
    <div className="page home">
      <div className="hero">
        <div className="hero-sub">{user ? `${user.name}${user.organisation ? ' · ' + user.organisation : ''}` : `Contrat ${CONTRACT.label} · ${CONTRACT.code}`}</div>
        <div className="card search">
          <div className="search-title">Où voulez-vous aller ?</div>
          <StationInput label="De" value={from} exclude={to} onChange={setFrom} />
          <button className="swap" aria-label="Inverser" onClick={() => { setFrom(to); setTo(from) }}>⇅</button>
          <StationInput label="Vers" value={to} exclude={from} onChange={setTo} />
          <button className="cta" onClick={() => onNew(from && to ? { from, to, fromSearch: true } : null)}>Acheter un billet</button>
        </div>
      </div>

      <p className="muted small center">Gares : {stationsSrc}</p>
      <h2>Trajets récents</h2>
      {history.length === 0 && <p className="muted">Vos trajets apparaîtront ici pour les racheter en un geste.</p>}
      {history.map((h) => (
        <div key={h.key} className="card row recent">
          <button className="recent-main" onClick={() => onRebuy(h)}>
            <div>
            <div className="route">{h.from} → {h.to}</div>
            <div className="muted small">
              {h.firstClass ? '1re' : '2e'} · {PERIODS.find((p) => p.id === h.period)?.label}{h.trainPlus ? ' · Train+' : ''} · {h.travellers.map((t) => t.firstName).join(', ')}
            </div>
            </div>
            <span className="pill">Racheter aujourd'hui</span>
          </button>
          <button className="recent-del" aria-label={`Supprimer le trajet ${h.from} → ${h.to}`} title="Supprimer de l'historique" onClick={() => onRemove(h.key)}>×</button>
        </div>
      ))}
    </div>
  )
}

/* ---------------- Achat ---------------- */
function Buy({ draft, setDraft, step, setStep, onOrdered, onCancel, requireLogin, user }) {
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }))
  const product = findProduct(draft)
  const steps = ['Trajet', 'Voyageurs', 'Confirmer']
  const canNext = [
    draft.from && draft.to && draft.from !== draft.to && product && STATIONS.find((x) => x.name === draft.from)?.uic && STATIONS.find((x) => x.name === draft.to)?.uic,
    draft.travellers.length > 0,
    true,
  ][step]

  return (
    <div className="page">
      <div className="stepper">
        {steps.map((s, i) => (
          <button key={s} className={i === step ? 'on' : i < step ? 'done' : ''} onClick={() => i < step && setStep(i)}>
            <b>{i + 1}</b>{s}
          </button>
        ))}
      </div>

      {step === 0 && <StepTrip draft={draft} set={set} product={product} />}
      {step === 1 && <StepTravellers draft={draft} set={set} user={user} />}
      {step === 2 && <StepSummary draft={draft} set={set} product={product} onOrdered={onOrdered} onBack={() => setStep(1)} />}

      {step < 2 && (
        <div className="footer-bar">
          <button className="ghost" onClick={() => (step === 0 ? onCancel() : setStep(step - 1))}>{step === 0 ? 'Annuler' : 'Retour'}</button>
          <button className="cta" disabled={!canNext} onClick={() => requireLogin(() => setStep(step + 1))}>
            Continuer
          </button>
        </div>
      )}
    </div>
  )
}

function StationInput({ label, value, onChange, exclude }) {
  const [q, setQ] = useState(value)
  const [open, setOpen] = useState(false)
  useEffect(() => setQ(value), [value])
  const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const matches = useMemo(
    () => STATIONS.filter((s) => s.name !== exclude && norm(s.name).includes(norm(q))).slice(0, 6),
    [q, exclude],
  )
  return (
    <label className="field station">
      <span>{label}</span>
      <input
        value={q} placeholder="Gare" autoComplete="off"
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setQ(e.target.value); onChange(''); setOpen(true) }}
      />
      {open && q !== value && matches.length > 0 && (
        <ul className="suggest">
          {matches.map((s) => (
            <li key={s.name} onMouseDown={() => { onChange(s.name); setQ(s.name); setOpen(false) }}>{s.name}</li>
          ))}
        </ul>
      )}
    </label>
  )
}

function Segmented({ options, value, onChange }) {
  return (
    <div className="seg">
      {options.map(([v, l, disabled]) => (
        <button key={String(v)} disabled={disabled} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  )
}

function StepTrip({ draft, set, product }) {
  const dateChips = [[today(), "Aujourd'hui"], [addDays(1), 'Demain']]
  const setDate = (date) => set({ date, period: draft.period === 'offpeak' ? 'offpeak' : suggestPeriod(date) })
  return (
    <>
      <div className="card">
        <StationInput label="De" value={draft.from} exclude={draft.to} onChange={(from) => set({ from })} />
        <button className="swap" aria-label="Inverser" onClick={() => set({ from: draft.to, to: draft.from })}>⇅</button>
        <StationInput label="Vers" value={draft.to} exclude={draft.from} onChange={(to) => set({ to })} />
      </div>

      <div className="card">
        <div className="label">Date</div>
        <div className="chips">
          {dateChips.map(([d, l]) => (
            <button key={d} className={draft.date === d ? 'on' : ''} onClick={() => setDate(d)}>{l}</button>
          ))}
          <input type="date" min={today()} value={draft.date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </div>
        <div className="muted small">{fmtDate(draft.date)} · aller simple</div>

        <div className="label">Classe</div>
        <Segmented options={[[false, '2e classe'], [true, '1re classe']]} value={draft.firstClass} onChange={(firstClass) => set({ firstClass })} />
      </div>

      <NextTrains from={draft.from} to={draft.to} date={draft.date} />

      <div className="card">
        <div className="label">Tarif</div>
        <Segmented
          options={PERIODS.map((p) => [p.id, p.label])}
          value={draft.period}
          onChange={(period) => set({ period, trainPlus: period === 'offpeak' ? true : draft.trainPlus })}
        />
        <label className="toggle">
          <input type="checkbox" checked={draft.trainPlus} disabled={draft.period === 'offpeak'} onChange={(e) => set({ trainPlus: e.target.checked })} />
          <span>Train+ <small className="muted">(bus/tram/métro inclus)</small></span>
        </label>
        <label className="toggle">
          <input type="checkbox" checked={draft.reduced} onChange={(e) => set({ reduced: e.target.checked })} />
          <span>Intervention majorée</span>
        </label>
        <div className="product">
          {product ? <>{product.name}</> : <span className="muted">Combinaison indisponible</span>}
        </div>
      </div>
    </>
  )
}

const hhmm = (d) => d.toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' })

function NextTrains({ from, to, date }) {
  const [state, setState] = useState({ loading: false, list: [] })
  useEffect(() => {
    if (!from || !to || from === to) return setState({ loading: false, list: [] })
    let alive = true
    setState((s) => ({ ...s, loading: true }))
    loadConnections(from, to, date).then((list) => alive && setState({ loading: false, list })).catch(() => alive && setState({ loading: false, list: [] }))
    return () => { alive = false }
  }, [from, to, date])
  if (!from || !to) return null
  return (
    <div className="card">
      <div className="label">Prochains trains <small className="muted">(iRail, temps réel)</small></div>
      {state.loading && <div className="muted small">Chargement…</div>}
      {!state.loading && state.list.length === 0 && <div className="muted small">Aucun horaire disponible.</div>}
      {state.list.map((c, i) => (
        <div key={i} className="train">
          <b>{hhmm(c.dep)}</b>{c.delay > 0 && <span className="late">+{c.delay}′</span>}
          <span className="muted">→ {hhmm(c.arr)}</span>
          <span className="muted small">{Math.floor(c.duration / 60)}h{String(c.duration % 60).padStart(2, '0')} · {c.changes ? `${c.changes} corresp.` : 'direct'}</span>
          <span className="pill">{c.vehicle}{c.platform ? ` · v.${c.platform}` : ''}</span>
        </div>
      ))}
      <div className="muted small">Le billet est valable sur tous les trains du jour choisi.</div>
    </div>
  )
}

function StepTravellers({ draft, set, user }) {
  const [q, setQ] = useState(() => (draft.travellers.length ? '' : (user?.name || '').split(/\s+/).slice(-1)[0] || ''))
  const [state, setState] = useState({ loading: false, list: [], error: null })
  const search = async (lastName) => {
    setState((s) => ({ ...s, loading: true, error: null }))
    try {
      const list = await api.employees({ contract: CONTRACT.code, product: '100Q20', lastName })
      setState({ loading: false, list, error: null })
    } catch (e) { setState({ loading: false, list: [], error: e.message }) }
  }
  useEffect(() => { search(q) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const selected = new Set(draft.travellers.map(travellerKey))
  const toggle = (t) => set({
    travellers: selected.has(travellerKey(t)) ? draft.travellers.filter((x) => travellerKey(x) !== travellerKey(t)) : [...draft.travellers, t],
  })
  const shown = [...draft.travellers, ...state.list.filter((t) => !selected.has(travellerKey(t)))]

  return (
    <div className="card">
      <div className="label">Qui voyage ? <small className="muted">(carnet d'adresses du portail)</small></div>
      <form className="search-row" onSubmit={(e) => { e.preventDefault(); search(q) }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom de l'employé" />
        <button className="cta">Chercher</button>
      </form>
      {state.loading && <div className="muted small">Recherche…</div>}
      {state.error && <p className="note err">{state.error}</p>}
      {!state.loading && shown.length === 0 && !state.error && <div className="muted small">Aucun employé trouvé.</div>}
      {shown.map((e) => {
        const on = selected.has(travellerKey(e))
        return (
          <label key={travellerKey(e)} className={`person ${on ? 'on' : ''}`}>
            <input type="checkbox" checked={on} onChange={() => toggle(e)} />
            <span className="avatar">{e.firstName[0]}{e.lastName[0]}</span>
            <span>
              <div>{e.firstName} {e.lastName}</div>
              <div className="muted small">{e.email} · {LANGS[e.lang] || e.lang}{e.group ? ` · ${e.group}` : ''}</div>
            </span>
          </label>
        )
      })}
      <p className="muted small">Un billet par voyageur, envoyé à son e-mail dans sa langue.</p>
    </div>
  )
}

function StepSummary({ draft, set, product, onOrdered, onBack }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const people = draft.travellers
  const eid = draft.delivery === 'eid'
  const [nrns, setNrns] = useState(() => Object.fromEntries(people.map((p) => [travellerKey(p), eidStore.get(p)])))
  const [editing, setEditing] = useState({})
  const [remember, setRemember] = useState(true)
  const nrnOk = !eid || people.every((p) => validNrn(nrns[travellerKey(p)]))
  const from = STATIONS.find((x) => x.name === draft.from), to = STATIONS.find((x) => x.name === draft.to)

  const go = async () => {
    setBusy(true); setError(null)
    try {
      const r = await api.addToBasket({
        contract: CONTRACT.code, product: product.code, date: draft.date, firstClass: draft.firstClass,
        fromId: toB2bStationId(from?.uic), toId: toB2bStationId(to?.uic), fromLabel: draft.from, toLabel: draft.to,
        delivery: draft.delivery, ref1: draft.ref1, ref2: draft.ref2,
        travellers: people.map((p) => (eid ? { ...p, nrn: nrnDigits(nrns[travellerKey(p)]) } : p)),
      })
      if (eid) people.forEach((p) => eidStore.set(p, remember ? nrnDigits(nrns[travellerKey(p)]) : ''))
      if (!r.added.length) throw new Error(r.failed.map((f) => `${f.traveller} : ${f.error}`).join(' · ') || 'Aucun billet ajouté.')
      onOrdered(r)
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  return (
    <>
      <div className="card">
        <div className="route big">{draft.from} → {draft.to}</div>
        <div className="muted">{fmtDate(draft.date)} · {draft.firstClass ? '1re' : '2e'} classe</div>
        <div className="product">{product?.name}</div>
        <div className="muted small">{people.map((p) => `${p.firstName} ${p.lastName}`).join(', ') || 'Aucun voyageur'}</div>
        <div className="muted small mono">B2B : {CONTRACT.code} / {product?.code} · {toB2bStationId(from?.uic) ?? '?'} → {toB2bStationId(to?.uic) ?? '?'}</div>
      </div>

      <div className="card">
        <div className="label">Livraison</div>
        <Segmented options={[['pdf', 'PDF par e-mail'], ['eid', 'Carte eID']]} value={draft.delivery} onChange={(delivery) => set({ delivery })} />
        {eid && (
          <div className="eid">
            <div className="muted small">Le billet est chargé sur la carte d'identité du voyageur : son n° de registre national est requis.</div>
            {people.map((p) => {
              const k = travellerKey(p), v = nrns[k] || '', saved = validNrn(v) && !editing[k]
              return (
                <div key={k} className="eid-row">
                  <span className="small"><b>{p.firstName} {p.lastName}</b></span>
                  {saved ? (
                    <span className="eid-saved">
                      <span className="mono">{maskNrn(v)}</span>
                      <button className="link" onClick={() => setEditing((e) => ({ ...e, [k]: true }))}>Modifier</button>
                      <button className="link danger" onClick={() => { eidStore.set(p, ''); setNrns((n) => ({ ...n, [k]: '' })) }}>Oublier</button>
                    </span>
                  ) : (
                    <label className="field">
                      <input
                        inputMode="numeric" autoComplete="off" placeholder="00.00.00-000.00" value={v}
                        onChange={(e) => setNrns((n) => ({ ...n, [k]: e.target.value }))}
                        onBlur={() => validNrn(v) && (setNrns((n) => ({ ...n, [k]: fmtNrn(v) })), setEditing((e) => ({ ...e, [k]: false })))}
                        className={v && !validNrn(v) ? 'invalid' : ''}
                      />
                      {v && !validNrn(v) && <span className="err-text">N° invalide (11 chiffres, clé de contrôle)</span>}
                    </label>
                  )}
                </div>
              )
            })}
            <label className="toggle">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              <span className="small">Mémoriser sur cet appareil</span>
            </label>
          </div>
        )}
        <details>
          <summary>Références client (optionnel)</summary>
          <label className="field"><span>Réf. 1</span><input value={draft.ref1} maxLength={50} onChange={(e) => set({ ref1: e.target.value })} placeholder="ex. projet, centre de coût" /></label>
          <label className="field"><span>Réf. 2</span><input value={draft.ref2} maxLength={50} onChange={(e) => set({ ref2: e.target.value })} /></label>
        </details>
      </div>

      <p className="muted small center">{people.length} billet{people.length > 1 ? 's' : ''}. Le prix est calculé par le portail SNCB une fois les billets dans le panier ; rien n'est facturé avant la validation finale.</p>
      {error && <p className="note err">{error}</p>}
      <div className="footer-bar">
        <button className="ghost" onClick={onBack}>Retour</button>
        <button className="cta" disabled={busy || !people.length || !nrnOk} onClick={go}>{busy ? 'Ajout au panier…' : 'Ajouter au panier'}</button>
      </div>
    </>
  )
}

/* ---------------- Panier (portail) ---------------- */
function Basket() {
  const [state, setState] = useState({ loading: true, basket: null, error: null })
  const [busy, setBusy] = useState(null)
  const [checkout, setCheckout] = useState(null) // récapitulatif renvoyé par le portail
  const [preparing, setPreparing] = useState(false)
  const [done, setDone] = useState(null)
  const load = () => api.basket().then((basket) => setState({ loading: false, basket, error: null })).catch((e) => setState({ loading: false, basket: null, error: e.message }))
  useEffect(() => { load() }, [])

  const remove = async (guid) => {
    setBusy(guid)
    try { setState({ loading: false, basket: await api.deleteLine(guid), error: null }) } catch (e) { setState((s) => ({ ...s, error: e.message })) } finally { setBusy(null) }
  }
  const finalize = async () => {
    setPreparing(true)
    try { setCheckout(await api.checkoutPrepare()) } catch (e) { setState((s) => ({ ...s, error: e.message })) } finally { setPreparing(false) }
  }

  if (done) return <OrderResult result={done} onClose={() => { setDone(null); setState((s) => ({ ...s, loading: true })); load() }} />

  if (state.loading) return <div className="page"><p className="muted">Chargement du panier…</p></div>
  const b = state.basket
  return (
    <div className="page">
      {state.error && <p className="note err">{state.error}</p>}
      {b && b.lines.length === 0 && <p className="muted">Votre panier est vide.</p>}
      {b?.lines.map((l) => (
        <div key={l.guid + l.traveller} className="card ticket">
          <div className="row">
            <div>
              <div className="route">{l.from} → {l.to}</div>
              <div className="muted small">{l.date} · {l.class === '01' ? '1re' : '2e'} · {l.traveller}</div>
              <div className="muted small">{l.productName || l.productCode}{l.ref1 ? ` · réf. ${l.ref1}` : ''}{l.delivery ? ` · ${l.delivery === 'EID' || /CARTE|ID/.test(l.delivery) ? 'eID' : 'PDF'}` : ''}</div>
            </div>
            <div className="price-col">
              <b>{eur(l.priceExclVat)}</b>
              <small className="muted">HTVA</small>
              <button className="ghost danger" disabled={busy === l.guid} onClick={() => remove(l.guid)}>{busy === l.guid ? '…' : 'Retirer'}</button>
            </div>
          </div>
        </div>
      ))}
      {b && b.lines.length > 0 && (
        <>
          <div className="total"><span>Total ({b.count} article{b.count > 1 ? 's' : ''})</span><b>{eur(b.totalInclVat)}</b></div>
          <p className="muted small center">TVA incluse · prix calculés par le portail SNCB</p>
          <button className="cta big" disabled={preparing} onClick={finalize}>{preparing ? 'Préparation…' : 'Valider la commande'}</button>
        </>
      )}
      {checkout && <Checkout data={checkout} onCancel={() => setCheckout(null)} onDone={(r) => { setCheckout(null); setDone(r) }} />}
      <button className="ghost full" onClick={() => { setState((s) => ({ ...s, loading: true })); load() }}>Actualiser</button>
    </div>
  )
}

/* ---------------- Finalisation ---------------- */
function Checkout({ data, onCancel, onDone }) {
  const [accepted, setAccepted] = useState(() => data.checkboxes.filter((c) => c.checked).map((c) => c.name))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [password, setPassword] = useState('')
  const [customerReference, setCustomerReference] = useState('')
  const login = session.get()?.login || savedLogin.get().username || ''
  const [fromManager, setFromManager] = useState(false)
  const [lockSaved, setLockSaved] = useState(false) // Android : mot de passe chiffré disponible
  useEffect(() => {
    if (!data.needsPassword) return
    if (isNative()) { secureCreds.status().then((st) => setLockSaved(st.saved)); return }
    passwordManager.get(login).then((c) => { if (c) { setPassword(c.password); setFromManager(true) } })
  }, [])
  const total = data.total ?? data.basket.totalInclVat
  const allAccepted = data.checkboxes.every((c) => accepted.includes(c.name)) && (!data.needsPassword || lockSaved || password.length > 0)
  const toggle = (n) => setAccepted((a) => (a.includes(n) ? a.filter((x) => x !== n) : [...a, n]))

  const confirm = async () => {
    setBusy(true); setError(null)
    let pw = password
    if (data.needsPassword && lockSaved) {
      try { pw = (await secureCreds.load('Confirmer la commande', `${eur(total)} · contrat ${CONTRACT.code}`)).password } catch (e) {
        setBusy(false)
        if (e.code === 'NONE') setLockSaved(false) // identifiants effacés (sécurité du téléphone modifiée) : saisie manuelle
        if (e.code !== 'CANCELLED') setError(e.message)
        return
      }
    }
    try { onDone(await api.checkoutConfirm(accepted, { password: pw, customerReference })) } catch (e) { setError(e.message); setBusy(false) } finally { setPassword('') }
  }

  return (
    <div className="sheet-backdrop" onClick={busy ? undefined : onCancel}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <div className="search-title">Confirmer la commande</div>
        <div className="recap">
          {data.basket.lines.map((l) => (
            <div key={l.guid + l.traveller} className="recap-line">
              <span>{l.traveller}<br /><small className="muted">{l.from} → {l.to} · {l.date} · {l.class === '01' ? '1re' : '2e'}</small></span>
              <b>{eur(l.priceExclVat)}</b>
            </div>
          ))}
        </div>
        <details>
          <summary>Récapitulatif du portail</summary>
          <p className="small portal-text">{data.text}</p>
        </details>
        {data.checkboxes.map((c) => (
          <label key={c.name} className="toggle">
            <input type="checkbox" checked={accepted.includes(c.name)} onChange={() => toggle(c.name)} />
            <span className="small">{c.label || c.name}</span>
          </label>
        ))}
        {data.customerRefMax > 0 && (
          <label className="field"><span>Votre référence (optionnel)</span>
            <input value={customerReference} maxLength={data.customerRefMax} onChange={(e) => setCustomerReference(e.target.value)} autoComplete="off" />
          </label>
        )}
        {data.needsPassword && lockSaved && <p className="muted small">🔒 Le mot de passe du portail sera déverrouillé par votre téléphone à la confirmation.</p>}
        {data.needsPassword && !lockSaved && (
          <form onSubmit={(e) => e.preventDefault()} className="pw-form">
            {/* identifiant caché : permet au gestionnaire de mots de passe de reconnaître le compte et de remplir le champ */}
            <input type="text" name="username" autoComplete="username" value={login} readOnly hidden />
            <label className="field"><span>Mot de passe du portail (exigé par la SNCB pour valider)</span>
              <input type="password" name="password" value={password} onChange={(e) => { setPassword(e.target.value); setFromManager(false) }} autoComplete="current-password" />
            </label>
            {fromManager && password && <span className="muted small">Rempli par votre gestionnaire de mots de passe.</span>}
          </form>
        )}
        {data.errors?.length > 0 && <p className="note err">{data.errors.join(' · ')}</p>}
        <div className="total"><span>Total TVAC</span><b>{eur(total)}</b></div>
        <p className="note">Commande <b>réelle</b>, facturée sur le contrat {CONTRACT.code}. Les billets seront envoyés aux voyageurs.</p>
        {error && <p className="note err">{error}</p>}
        <button className="cta big" disabled={busy || !allAccepted} onClick={confirm}>
          {busy ? 'Commande en cours…' : `${data.confirmLabel || 'Confirmer'} · ${eur(total)}`}
        </button>
        <button className="ghost full" disabled={busy} onClick={onCancel}>Annuler</button>
      </div>
    </div>
  )
}

function OrderResult({ result, onClose }) {
  return (
    <div className="page">
      <div className={`card result ${result.success ? 'ok' : 'ko'}`}>
        <div className="result-icon">{result.success ? '✓' : '!'}</div>
        <div className="search-title">{result.success ? 'Commande confirmée' : 'Résultat à vérifier'}</div>
        {result.orderNo && <div>N° de commande : <b>{result.orderNo}</b></div>}
        {result.errors?.length > 0 && <p className="note err">{result.errors.join(' · ')}</p>}
        <p className="small portal-text">{result.text}</p>
        {!result.success && <p className="muted small">Commande non confirmée par le portail : vérifiez « Billets » et le panier avant de réessayer.</p>}
      </div>
      <button className="cta big" onClick={onClose}>Retour au panier</button>
    </div>
  )
}

/* ---------------- Billets achetés (portail) ---------------- */
const norm = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const stationName = (portalLabel) => STATIONS.find((s) => norm(s.name) === norm(portalLabel))?.name || null
const fmtIso = (iso) => (iso ? fmtDate(iso) : '—')

// Le billet est-il pour cette personne ? Tous les mots du nom connecté doivent figurer dans le nom du voyageur
// (insensible aux accents, à la casse et à l'ordre prénom/nom ; tolère les prénoms multiples).
const isMine = (traveller, name) => {
  const want = norm(name).split(' ').filter(Boolean), have = new Set(norm(traveller).split(' '))
  return want.length > 0 && want.every((w) => have.has(w))
}

function Tickets({ user, onRebuy, onLogin }) {
  const [scope, setScope] = useState('mine')
  const [state, setState] = useState({ loading: !!user, orders: [], error: null })
  const [busy, setBusy] = useState(null)
  const [pdf, setPdf] = useState(null) // { url, blob }
  const [kept, setKept] = useState([]) // billets gardés hors ligne
  const loadKept = () => offline.list().then(setKept).catch(() => {})
  const load = () => {
    if (!user) return setState({ loading: false, orders: [], error: null })
    setState((s) => ({ ...s, loading: true, error: null }))
    api.tickets().then((orders) => setState({ loading: false, orders, error: null })).catch((e) => setState({ loading: false, orders: [], error: e.message }))
  }
  useEffect(() => { load(); loadKept() }, [user])
  useEffect(() => () => pdf && URL.revokeObjectURL(pdf.url), [pdf])
  const keptKeys = new Set(kept.map((k) => k.key))

  const show = (blob, t, code) => setPdf({ blob, url: URL.createObjectURL(blob), ticket: t, code })
  const open = async (t) => {
    setBusy(t.key)
    try {
      const k = keptKeys.has(t.key) && await offline.get(t.key)
      if (k) show(k.pdf, t, k.code || undefined)
      else show(await api.ticketPdf(t.pdfId), t)
    } catch (e) { setState((s) => ({ ...s, error: e.message })) } finally { setBusy(null) }
  }
  const keep = async (t) => {
    setBusy(t.key)
    try {
      const blob = await api.ticketPdf(t.pdfId)
      const { order, key, pdfId, ...ticket } = t
      const code = await extractBarcode(blob).catch(() => null)
      await offline.save(key, ticket, { dossier: order.dossier, status: order.status, customerRef: order.customerRef }, blob, code)
      await loadKept()
    } catch (e) { setState((s) => ({ ...s, error: `Billet non gardé : ${e.message}` })) } finally { setBusy(null) }
  }

  // Billets du portail + billets gardés (ceux-ci restent visibles hors connexion ou hors réseau).
  const online = state.orders.flatMap((o) => (o.tickets || []).map((t) => ({ ...t, order: o, key: ticketKey(t, o.dossier) })))
  const onlineKeys = new Set(online.map((t) => t.key))
  const everything = [...online, ...kept.filter((k) => !onlineKeys.has(k.key)).map((k) => ({ ...k.ticket, order: k.order, key: k.key }))]
  const canFilter = !!user?.name && online.length > 0
  const mineCount = canFilter ? everything.filter((t) => isMine(t.traveller, user.name)).length : everything.length
  const all = canFilter && scope === 'mine' ? everything.filter((t) => isMine(t.traveller, user.name)) : everything
  const t0 = today()
  const upcoming = all.filter((t) => t.travelDate >= t0).sort((a, b) => a.travelDate.localeCompare(b.travelDate))
  const past = all.filter((t) => !(t.travelDate >= t0)).sort((a, b) => (b.travelDate || '').localeCompare(a.travelDate || ''))

  const card = (t) => {
    const from = stationName(t.from), to = stationName(t.to)
    return (
      <div key={t.key} className={`card ticket ${t.travelDate >= t0 ? '' : 'past'}`}>
        <div className="ticket-head">
          <DateChip iso={t.travelDate} today={t0} />
          <div className="ticket-main">
            <div className="route">{t.from} → {t.to}</div>
            <div className="muted small">{t.class === '01' ? '1re' : '2e'} classe · {t.traveller}</div>
            <div className="muted small">{t.product}</div>
            <div className="muted small mono">Dossier {t.order.dossier} · {t.order.status}{t.order.customerRef ? ` · réf. ${t.order.customerRef}` : ''}</div>
          </div>
          <b className="ticket-price">{eur(t.grossPrice)}</b>
        </div>
        <div className="ticket-actions">
          {(t.pdfId || keptKeys.has(t.key)) && <button className="pill-btn" disabled={busy === t.key} onClick={() => open(t)}>{busy === t.key ? '…' : 'Voir le billet'}</button>}
          {keptKeys.has(t.key)
            ? <span className="kept"><Icon name="check" /> Téléchargé</span>
            : t.pdfId && <button className="pill-btn ghosty" disabled={busy === t.key} onClick={() => keep(t)}><Icon name="download" /> Télécharger</button>}
          {from && to && <button className="pill-btn ghosty" onClick={() => onRebuy({ from, to, firstClass: t.class === '01', fromSearch: true })}>Racheter</button>}
        </div>
      </div>
    )
  }

  return (
    <div className="page">
      {canFilter && !state.loading && everything.length > 0 && (
        <Segmented options={[['mine', `Mes billets (${mineCount})`], ['all', `Tous (${everything.length})`]]} value={scope} onChange={setScope} />
      )}
      {!user && (
        <div className="card">
          <p className="muted small">{kept.length ? 'Billets téléchargés sur cet appareil. ' : ''}Connectez-vous pour retrouver tous les billets achetés sur le portail.</p>
          <button className="cta" onClick={onLogin}>Se connecter</button>
        </div>
      )}
      {state.loading && <p className="muted">Récupération des commandes sur le portail…</p>}
      {state.error && <p className="note err">{state.error}</p>}
      {user && !state.loading && !state.error && all.length === 0 && (
        <p className="muted">{scope === 'mine' && everything.length ? `Aucun billet à votre nom (${user.name}) sur les 90 derniers jours.` : 'Aucun billet sur les 90 derniers jours.'}</p>
      )}
      {upcoming.length > 0 && <h2>À venir</h2>}
      {upcoming.map(card)}
      {past.length > 0 && <h2>Passés</h2>}
      {past.map(card)}
      {user && !state.loading && <button className="ghost full" onClick={load}>Actualiser</button>}
      <p className="muted small center">Commandes E-Ticketing des 90 derniers jours, lues sur le portail.{kept.length ? ` ${kept.length} billet${kept.length > 1 ? 's' : ''} téléchargé${kept.length > 1 ? 's' : ''} sur cet appareil (disponible${kept.length > 1 ? 's' : ''} hors ligne).` : ''}</p>
      {pdf && <TicketView pdf={pdf} onClose={() => setPdf(null)} />}
    </div>
  )
}

// Billet à présenter : code Aztec en grand (extrait du PDF), PDF complet en dessous.
function TicketView({ pdf, onClose }) {
  const t = pdf.ticket
  const [code, setCode] = useState(pdf.code ?? undefined) // undefined = extraction en cours, null = pas de code
  const [showPdf, setShowPdf] = useState(false)
  const [pdfErr, setPdfErr] = useState('')
  const native = isNative()
  useEffect(() => { if (pdf.code === undefined) extractBarcode(pdf.blob).then(setCode).catch(() => setCode(null)) }, [pdf])
  // Web : sans code lisible, on affiche directement le PDF. Android : le PDF s'ouvre dans l'application PDF du téléphone, à la demande.
  useEffect(() => { if (code === null && !native) setShowPdf(true) }, [code, native])
  const openFull = async () => {
    if (!native) { setShowPdf(true); return }
    setPdfErr('')
    const name = t ? `billet-${t.travelDate || ''}-${t.from}-${t.to}-${t.traveller}` : 'billet'
    try { await openPdf(pdf.blob, name) } catch (e) {
      setPdfErr(e?.code === 'NO_APP' ? 'Aucune application ne sait ouvrir les PDF sur ce téléphone.' : "Impossible d'ouvrir le PDF.")
    }
  }
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet pdf-sheet" onClick={(e) => e.stopPropagation()}>
        {t && (
          <div className="ticket-id">
            <b>{t.traveller}</b>
            <span>{fmtIso(t.travelDate)} · {t.from} → {t.to} · {t.class === '01' ? '1re' : '2e'}</span>
          </div>
        )}
        {code && <div className="aztec"><img src={code} alt="Code du billet à présenter au contrôle" /></div>}
        {code === undefined && <p className="muted center">Lecture du code…</p>}
        {code && <p className="muted small center">À présenter au contrôle. Augmentez la luminosité de l'écran si besoin.</p>}
        {code === null && native && <p className="muted small center">Pas de code lisible dans ce billet : ouvrez le PDF.</p>}
        {showPdf ? <PdfView blob={pdf.blob} /> : <button className={code === null && native ? 'cta big' : 'ghost full'} onClick={openFull}>Voir le billet complet (PDF)</button>}
        {pdfErr && <p className="note err">{pdfErr}</p>}
        <button className="ghost full" onClick={onClose}>Fermer</button>
      </div>
    </div>
  )
}

// Voile de chargement qui bloque toute l'interface (connexion en cours).
function Blocking({ text }) {
  return (
    <div className="blocking" role="alertdialog" aria-busy="true" aria-live="polite" onClick={(e) => e.stopPropagation()}>
      <div className="blocking-box"><span className="spinner" aria-hidden="true" />{text}</div>
    </div>
  )
}

/* Icônes monochromes (currentColor) */
function Icon({ name }) {
  const p = {
    home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />,
    ticket: <path d="M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v3a2 2 0 0 0 0 4v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 0 0-4zM14 5v2m0 3v1m0 3v1m0 3v2" />,
    cart: <path d="M3 4h2l2.4 10.2a1 1 0 0 0 1 .8h8.9a1 1 0 0 0 1-.8L20 7H6.2M9 20a1 1 0 1 0 0-.01M17 20a1 1 0 1 0 0-.01" />,
    download: <path d="M12 4v11m-5-5 5 5 5-5M5 20h14" />,
    check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  }[name]
  return <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{p}</svg>
}

/* Pastille de date (jour de voyage) */
function DateChip({ iso, today: t0 }) {
  if (!iso) return <div className="date-chip">—</div>
  const d = new Date(iso + 'T12:00:00')
  const diff = Math.round((d - new Date(t0 + 'T12:00:00')) / 864e5)
  const rel = diff === 0 ? "Aujourd'hui" : diff === 1 ? 'Demain' : diff === -1 ? 'Hier' : null
  return (
    <div className={`date-chip ${diff === 0 ? 'today' : diff < 0 ? 'past' : ''}`}>
      <span className="dc-wd">{d.toLocaleDateString('fr-BE', { weekday: 'short' }).replace('.', '')}</span>
      <span className="dc-day">{d.getDate()}</span>
      <span className="dc-mo">{d.toLocaleDateString('fr-BE', { month: 'short' }).replace('.', '')}</span>
      {rel && <span className="dc-rel">{rel}</span>}
    </div>
  )
}
