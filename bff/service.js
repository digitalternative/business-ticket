// Logique métier commune au BFF (server.js) et à l'app Android (qui l'exécute directement, sans serveur) :
// validation des entrées et enchaînement des appels au client portail. Aucune dépendance Node.
import { PortalError } from './portal.js'

export const str = (v, max = 120) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export function credentials(body) {
  const username = str(body?.username, 241), password = typeof body?.password === 'string' ? body.password : ''
  if (!username || !password) throw new PortalError('Identifiant et mot de passe requis.', 400)
  return { username, password }
}

export function employeesQuery(q = {}) {
  return {
    contract: str(q.contract, 20) || 'BEVB',
    product: str(q.product, 20) || '100Q20',
    lastName: str(q.lastName, 60),
    firstName: str(q.firstName, 60),
  }
}

// Une commande = un produit, un trajet, N voyageurs → N lignes de panier.
export async function addToBasket(portal, b = {}) {
  const date = str(b.date, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new PortalError('Date invalide (AAAA-MM-JJ).', 400)
  if (!/^\d{10}$/.test(str(b.fromId)) || !/^\d{10}$/.test(str(b.toId))) throw new PortalError('Gares invalides.', 400)
  const travellers = Array.isArray(b.travellers) ? b.travellers.slice(0, 20) : []
  if (!travellers.length) throw new PortalError('Au moins un voyageur.', 400)
  const added = [], failed = []
  for (const t of travellers) {
    const traveller = { firstName: str(t.firstName, 60), lastName: str(t.lastName, 60), email: str(t.email, 120), lang: str(t.lang, 2) || 'fr', staffNo: str(t.staffNo, 30), nrn: str(t.nrn, 20) }
    if (!traveller.firstName || !traveller.lastName || !/^\S+@\S+\.\S+$/.test(traveller.email)) {
      failed.push({ traveller: `${traveller.firstName} ${traveller.lastName}`, error: 'Prénom, nom et e-mail requis.' }); continue
    }
    try {
      await portal.addLine({
        contract: str(b.contract, 20) || 'BEVB', product: str(b.product, 20), date, firstClass: !!b.firstClass,
        fromId: b.fromId, toId: b.toId, fromLabel: str(b.fromLabel), toLabel: str(b.toLabel),
        delivery: b.delivery === 'eid' ? 'eid' : 'pdf', ref1: str(b.ref1, 50), ref2: str(b.ref2, 50), traveller,
      })
      added.push(`${traveller.firstName} ${traveller.lastName}`)
    } catch (e) {
      if (e.status === 401) throw e
      failed.push({ traveller: `${traveller.firstName} ${traveller.lastName}`, error: e.message })
    }
  }
  return { added, failed, basket: await portal.basket() }
}

export function deleteLine(portal, guid) {
  return portal.deleteLine(String(guid || ''))
}

// Billets déjà achetés (Commandes E-Ticketing), 90 jours par défaut.
export function tickets(portal, q = {}) {
  const d = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10)
  const re = /^\d{4}-\d{2}-\d{2}$/
  return portal.orders({ from: re.test(q.from) ? q.from : d(-90), to: re.test(q.to) ? q.to : d(0) })
}

// Confirmation finale : commande réelle. Exige une confirmation explicite.
export function confirm(portal, body = {}) {
  if (body.confirm !== true) throw new PortalError('Confirmation explicite requise.', 400)
  const accepted = Array.isArray(body.accepted) ? body.accepted.filter((x) => typeof x === 'string').slice(0, 10) : []
  const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '' // transmis au portail, jamais conservé ni journalisé
  return portal.confirmCheckout({ accepted, password, customerReference: str(body.customerReference, 40) })
}
