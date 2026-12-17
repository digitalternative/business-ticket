// Deux modes, même interface `api` :
// - navigateur : appels au BFF Node (/api, proxifié par Vite) ;
// - app Android (Capacitor) : la logique du BFF (bff/portal.js + bff/service.js) tourne dans l'app et parle
//   directement au portail SNCB en HTTPS via le HTTP natif ; aucun serveur intermédiaire.
export const isNative = () => !!window.Capacitor?.isNativePlatform?.()
const apiBase = () => '/api'
// Jeton de session : sessionStorage (disparaît à la fermeture de l'onglet), ou localStorage si « Rester connecté ».
// Le mot de passe n'est jamais stocké.
const KEY = 'bff.session'
const LOGIN_KEY = 'poc.login' // identifiant retenu (« Se souvenir de moi »)

const read = (store) => { try { return JSON.parse(store.getItem(KEY)) } catch { return null } }
export const session = {
  get: () => read(sessionStorage) || read(localStorage),
  set: (s, persist) => { session.clear(); (persist ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(s)) },
  clear: () => { sessionStorage.removeItem(KEY); localStorage.removeItem(KEY) },
}

// Gestionnaire de mots de passe du navigateur / du téléphone (Credential Management API, Chrome & Android).
// C'est lui qui garde le mot de passe, chiffré, et le rend à l'app avec l'accord de l'utilisateur ; l'app ne le stocke jamais.
export const passwordManager = {
  supported: () => typeof window !== 'undefined' && 'PasswordCredential' in window && !!navigator.credentials,
  // Propose d'enregistrer (ou de mettre à jour) l'identifiant et le mot de passe dans le gestionnaire.
  save: async (id, password) => {
    if (!passwordManager.supported()) return false
    try { await navigator.credentials.store(new window.PasswordCredential({ id, password, name: id })); return true } catch { return false }
  },
  // Récupère le mot de passe enregistré (le navigateur peut demander une confirmation ou un choix de compte).
  get: async (id) => {
    if (!passwordManager.supported()) return null
    try {
      const c = await navigator.credentials.get({ password: true, mediation: 'optional' })
      return c && c.type === 'password' && (!id || c.id === id) ? { id: c.id, password: c.password } : null
    } catch { return null }
  },
}

export const savedLogin = {
  get: () => { try { return JSON.parse(localStorage.getItem(LOGIN_KEY)) || {} } catch { return {} } },
  set: (v) => localStorage.setItem(LOGIN_KEY, JSON.stringify(v)),
  clear: () => localStorage.removeItem(LOGIN_KEY),
}

let onUnauthorized = () => {}
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn }

export class ApiError extends Error {
  constructor(message, status, data) { super(message); this.status = status; this.data = data }
}

// Toute réponse qui contient l'état du panier met à jour la bulle (événement écouté par l'App).
function notifyBasket(method, path, data) {
  const b = /^\/(basket|checkout)/.test(path) && data && (data.basketAfter || data.basket || (typeof data.count === 'number' ? data : null))
  if (b && typeof b.count === 'number') window.dispatchEvent(new CustomEvent('basket:count', { detail: b.count }))
  else if (/^\/(basket|checkout\/confirm)/.test(path) && method !== 'GET') window.dispatchEvent(new CustomEvent('basket:stale'))
}

async function call(method, path, body) {
  const s = session.get()
  let res
  try {
    res = await fetch(`${apiBase()}${path}`, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(s?.token ? { Authorization: `Bearer ${s.token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError('Serveur (BFF) injoignable.', 0)
  }
  const data = await res.json().catch(() => ({}))
  if (res.status === 401 && path !== '/login') { session.clear(); onUnauthorized() }
  if (!res.ok) throw new ApiError(data.error || `Erreur ${res.status}`, res.status, data)
  notifyBasket(method, path, data)
  return data
}

const httpApi = {
  health: () => call('GET', '/health'),
  login: async (username, password) => {
    const r = await call('POST', '/login', { username, password })
    session.set({ token: r.token, user: r.user, mode: r.mode, login: username })
    return r
  },
  me: () => call('GET', '/me'),
  logout: async () => { try { await call('POST', '/logout') } finally { session.clear() } },
  employees: (q) => call('GET', `/employees?${new URLSearchParams(q)}`),
  basket: () => call('GET', '/basket'),
  addToBasket: (order) => call('POST', '/basket', order),
  deleteLine: (guid) => call('DELETE', `/basket/${guid}`),
  tickets: (q = {}) => call('GET', `/tickets?${new URLSearchParams(q)}`),
  ticketPdf: async (id) => {
    const s = session.get()
    const res = await fetch(`${apiBase()}/tickets/${encodeURIComponent(id)}/pdf`, { headers: { Authorization: `Bearer ${s?.token}` } })
    if (res.status === 401) { session.clear(); onUnauthorized() }
    if (!res.ok) throw new ApiError((await res.json().catch(() => ({}))).error || `Erreur ${res.status}`, res.status)
    return res.blob()
  },
  checkoutPrepare: () => call('POST', '/checkout/prepare'),
  checkoutConfirm: (accepted, extra = {}) => call('POST', '/checkout/confirm', { confirm: true, accepted, ...extra }),
}

/* ---------- Mode app Android : logique du BFF exécutée dans l'app ---------- */
let keepAliveTimer = null
let portal = null // client portail de la session en cours (cookies gardés par Android, jamais exportés)
const modules = () => Promise.all([import('../../bff/portal.js'), import('../../bff/service.js'), import('./nativeTransport.js')])

async function local(method, path, fn) {
  if (path !== '/login' && path !== '/health' && !portal) { session.clear(); onUnauthorized(); throw new ApiError('Non connecté.', 401) }
  let data
  try { data = await fn() } catch (e) {
    const status = e.status || 500
    if (status === 401 && path !== '/login') { portal = null; session.clear(); onUnauthorized() }
    throw new ApiError(typeof e.status === 'number' ? e.message : 'Erreur interne.', status)
  }
  notifyBasket(method, path, data)
  return data
}

const localApi = {
  health: async () => ({ ok: true, mode: 'app' }),
  login: (username, password) => local('POST', '/login', async () => {
    const [{ PortalClient }, svc, { nativeTransport }] = await modules()
    const creds = svc.credentials({ username, password })
    const client = new PortalClient({ transport: nativeTransport() })
    await client.http.clear() // repart d'une session portail vierge
    const user = await client.login(creds.username, creds.password) // le mot de passe n'est pas conservé
    portal = client
    // Garde la session portail ouverte tant que l'app est au premier plan (les minuteries s'arrêtent en arrière-plan).
    clearInterval(keepAliveTimer)
    keepAliveTimer = setInterval(() => portal?.keepAlive().catch(() => {}), 10 * 60 * 1000)
    session.set({ token: 'app', user, mode: 'app', login: username })
    return { user, mode: 'app' }
  }),
  me: () => local('GET', '/me', async () => ({ user: session.get()?.user, mode: 'app' })),
  logout: async () => { try { await portal?.logout() } catch { /* session déjà fermée */ } finally { clearInterval(keepAliveTimer); portal = null; session.clear() } },
  employees: (q) => local('GET', '/employees', async () => { const [, svc] = await modules(); return portal.employees(svc.employeesQuery(q)) }),
  basket: () => local('GET', '/basket', () => portal.basket()),
  addToBasket: (order) => local('POST', '/basket', async () => { const [, svc] = await modules(); return svc.addToBasket(portal, order) }),
  deleteLine: (guid) => local('DELETE', '/basket', async () => { const [, svc] = await modules(); return svc.deleteLine(portal, guid) }),
  tickets: (q = {}) => local('GET', '/tickets', async () => { const [, svc] = await modules(); return svc.tickets(portal, q) }),
  ticketPdf: (id) => local('GET', '/tickets/pdf', async () => { const { type, body } = await portal.ticketPdf(id); return new Blob([body], { type: type || 'application/pdf' }) }),
  checkoutPrepare: () => local('POST', '/checkout/prepare', () => portal.prepareCheckout()),
  checkoutConfirm: (accepted, extra = {}) => local('POST', '/checkout/confirm', async () => { const [, svc] = await modules(); return svc.confirm(portal, { confirm: true, accepted, ...extra }) }),
}

// Au démarrage de l'app Android, la session portail précédente n'existe plus (cookies de session effacés) : on repart déconnecté.
if (isNative()) session.clear()

export const api = isNative() ? localApi : httpApi
