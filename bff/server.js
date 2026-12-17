// BFF « Billets Pro » : API JSON pour l'app mobile, adossée au portail B2B SNCB.
import express from 'express'
import { randomBytes } from 'node:crypto'
import { PortalClient, PortalError, BASE, PATHS } from './portal.js'
import { MockPortal } from './mock.js'
import * as svc from './service.js'

const PORT = Number(process.env.PORT || 8787)
const MOCK = process.env.BFF_MOCK === '1'
// Origines autorisées : l'app web (Vite) et l'app Android Capacitor (WebView servi depuis http(s)://localhost).
const APP_ORIGINS = new Set((process.env.APP_ORIGIN || 'http://localhost:5179,http://localhost,https://localhost').split(',').map((s) => s.trim()))
const IDLE_MS = 30 * 60 * 1000 // session normale : 30 min d'inactivité

const app = express()
app.disable('x-powered-by')
app.use(express.json({ limit: '50kb' }))

// CORS restreint à l'app (en dev, Vite proxifie /api : CORS inutile).
app.use((req, res, next) => {
  if (APP_ORIGINS.has(req.headers.origin)) {
    res.set({ 'Access-Control-Allow-Origin': req.headers.origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, DELETE', Vary: 'Origin' })
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204)
  res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' })
  next()
})

/* ---------- sessions (mémoire) ---------- */
const sessions = new Map() // token -> { portal, user, last }
setInterval(() => {
  const now = Date.now()
  for (const [t, s] of sessions) {
    if (now - s.last > IDLE_MS) { sessions.delete(t); s.portal.logout?.().catch(() => {}) }
  }
}, 60_000).unref()

function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '')
  const s = token && sessions.get(token)
  if (!s) return res.status(401).json({ error: 'Non connecté.' })
  s.last = Date.now()
  req.s = s; req.token = token
  next()
}

// Anti-bruteforce minimal : 5 tentatives / minute / IP (connexion), et 5 / minute / session (mot de passe à la commande).
const attempts = new Map()
setInterval(() => { const now = Date.now(); for (const [k, l] of attempts) if (!l.some((t) => now - t < 60_000)) attempts.delete(k) }, 60_000).unref()
function loginLimiter(req, res, next) {
  const now = Date.now(), k = req.token ? `s:${req.token}` : `ip:${req.ip}`
  const list = (attempts.get(k) || []).filter((t) => now - t < 60_000)
  if (list.length >= 5) return res.status(429).json({ error: 'Trop de tentatives, réessayez dans une minute.' })
  attempts.set(k, [...list, now])
  next()
}

const wrap = (fn) => async (req, res) => {
  try { res.json(await fn(req, res)) } catch (e) {
    const status = e instanceof PortalError ? e.status : 500
    if (status === 401 && req.token) sessions.delete(req.token)
    if (status >= 500) console.error(`[${req.method} ${req.path}]`, e.message)
    res.status(status).json({ error: e instanceof PortalError ? e.message : 'Erreur interne du BFF.' })
  }
}

const { str } = svc

/* ---------- routes ---------- */
app.get('/api/health', (req, res) => res.json({ ok: true, mode: MOCK ? 'mock' : 'portal', portal: MOCK ? null : BASE }))

app.post('/api/login', loginLimiter, wrap(async (req) => {
  const { username, password } = svc.credentials(req.body)
  const portal = MOCK ? new MockPortal() : new PortalClient()
  const user = await portal.login(username, password) // le mot de passe n'est pas conservé
  const token = randomBytes(32).toString('base64url')
  sessions.set(token, { portal, user, last: Date.now() })
  return { token, user, mode: MOCK ? 'mock' : 'portal' }
}))

app.post('/api/logout', auth, wrap(async (req) => {
  sessions.delete(req.token)
  await req.s.portal.logout()
  return { ok: true }
}))

app.get('/api/me', auth, wrap(async (req) => ({ user: req.s.user, mode: MOCK ? 'mock' : 'portal' })))
app.get('/api/contracts', auth, wrap((req) => req.s.portal.contracts()))
app.get('/api/products', auth, wrap((req) => req.s.portal.products(str(req.query.contract, 20) || 'BEVB')))

app.get('/api/employees', auth, wrap((req) => req.s.portal.employees(svc.employeesQuery(req.query))))

app.get('/api/basket', auth, wrap((req) => req.s.portal.basket()))

app.post('/api/basket', auth, wrap((req) => svc.addToBasket(req.s.portal, req.body)))

app.delete('/api/basket/:guid', auth, wrap((req) => svc.deleteLine(req.s.portal, req.params.guid)))

// Billets déjà achetés (Commandes E-Ticketing), 90 jours par défaut.
app.get('/api/tickets', auth, wrap((req) => svc.tickets(req.s.portal, req.query)))

app.get('/api/tickets/:id/pdf', auth, async (req, res) => {
  try {
    const { type, body } = await req.s.portal.ticketPdf(req.params.id)
    res.set({ 'Content-Type': type || 'application/pdf', 'Content-Disposition': 'inline; filename="billet.pdf"' }).send(Buffer.from(body))
  } catch (e) {
    if (e.status === 401) sessions.delete(req.token)
    res.status(e.status || 500).json({ error: e.message })
  }
})

// Finalisation en deux temps : préparer (récapitulatif du portail) puis confirmer (commande réelle).
app.post('/api/checkout/prepare', auth, wrap((req) => req.s.portal.prepareCheckout()))
app.post('/api/checkout/confirm', auth, loginLimiter, wrap((req) => svc.confirm(req.s.portal, req.body)))

app.listen(PORT, () => console.log(`BFF Billets Pro sur http://localhost:${PORT} (mode ${MOCK ? 'SIMULÉ' : 'portail ' + BASE})`))
