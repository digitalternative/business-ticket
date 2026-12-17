// Portail simulé (BFF_MOCK=1) : même interface que PortalClient, sans appel réseau.
// Identifiants de démo : demo / demo
import { randomUUID } from 'node:crypto'
import { PortalError, validNrn } from './portal.js'

const PRODUCTS = [
  ['100Q20', 'Ticket Toute Heure Adulte(26-64 ans)'], ['100Q22', 'Ticket Toute Heure Adulte(26-64 ans)Train+'],
  ['100Q23', 'Ticket Heures Creuses Adulte(26-64 ans)Train+'], ['100Q21', 'Ticket Week-end Adulte(26-64 ans)'],
  ['100Q24', 'Ticket Week-end Adulte(26-64 ans)Train+'], ['100Q50', 'Ticket Toute Heure Intervention Majorée'],
  ['100Q52', 'Ticket Toute Heure Intervention Majorée Train+'], ['100Q53', 'Ticket Heures Creuses Intervention Majorée Train+'],
  ['100Q93', 'Ticket Week-end Intervention Majorée'], ['100Q54', 'Ticket Week-end Intervention Majorée Train+'],
  ['110800', 'SUPPLEMENT VERS BRUSSELS AIRPORT'], ['110700', 'SUPPLEMENT DE BRUSSELS AIRPORT'],
].map(([code, name]) => ({ code, name }))

const EMPLOYEES = [
  { lastName: 'DEMO', firstName: 'ALEX', email: 'alex.demo@example.org', group: null, lang: 'fr' },
  { lastName: 'MARTIN', firstName: 'JULIE', email: 'julie.martin@example.org', group: 'Projet A', lang: 'fr' },
  { lastName: 'JANSSENS', firstName: 'PIETER', email: 'pieter.janssens@example.org', group: 'Projet A', lang: 'nl' },
  { lastName: 'DUBOIS', firstName: 'SARAH', email: 'sarah.dubois@example.org', group: null, lang: 'fr' },
]

export class MockPortal {
  constructor() { this.lines = [] }

  async login(username, password) {
    await new Promise((r) => setTimeout(r, 300))
    if (username !== 'demo' || password !== 'demo') throw new PortalError('Identifiant ou mot de passe incorrect.', 401)
    return { name: 'ALEX DEMO', organisation: 'ORGANISATION DE DÉMO' }
  }
  async logout() { this.lines = [] }
  async keepAlive() { return true }
  async contracts() { return [{ code: 'BEVB', label: 'E-Ticketing - BEVB' }] }
  async products() { return PRODUCTS }
  async employees({ lastName = '', firstName = '' }) {
    const m = (a, b) => a.toLowerCase().includes(b.toLowerCase())
    return EMPLOYEES.filter((e) => m(e.lastName, lastName) && m(e.firstName, firstName))
  }
  async addLine(o) {
    if (o.delivery === 'eid' && !validNrn(o.traveller.nrn)) throw new PortalError('N° de registre national invalide pour la carte eID.', 400)
    const [y, m, d] = o.date.split('-')
    const h = [...(o.fromId + o.toId)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 7)
    const base = 3 + (h % 2200) / 100 // prix TVAC fictif entre 3 et 25 €
    this.lines.push({
      guid: randomUUID(), productCode: o.product, productName: PRODUCTS.find((p) => p.code === o.product)?.name || o.product,
      traveller: `${o.traveller.firstName} ${o.traveller.lastName}`.toUpperCase(), class: o.firstClass ? '01' : '02',
      date: `${d}/${m}/${y}`, from: o.fromLabel?.toUpperCase() || o.fromId, to: o.toLabel?.toUpperCase() || o.toId,
      ref1: o.ref1 || null, ref2: o.ref2 || null,
      priceExclVat: Math.round(base * (o.firstClass ? 1.54 : 1) / 1.06 * 100) / 100, delivery: o.delivery === 'eid' ? 'EID' : 'PDF',
    })
  }
  async basket() {
    const excl = this.lines.reduce((a, l) => a + l.priceExclVat, 0)
    return { count: this.lines.length, totalInclVat: Math.round(excl * 1.06 * 100) / 100, lines: this.lines }
  }
  async deleteLine(guid) {
    if (!this.lines.some((l) => l.guid === guid)) throw new PortalError('Ligne introuvable dans le panier', 404)
    this.lines = this.lines.filter((l) => l.guid !== guid)
    return this.basket()
  }

  async prepareCheckout() {
    const basket = await this.basket()
    if (!basket.lines.length) throw new PortalError('Le panier est vide.', 400)
    this.prepared = Date.now()
    return {
      basket, url: '/fr/b2b/Buy/ShoppingBasket/Confirmation (simulé)',
      text: `E-Ticketing - BEVB · ${basket.lines.length} article(s) · Les titres de transport seront envoyés par e-mail aux voyageurs.`,
      checkboxes: [{ name: 'accept', label: "J'accepte les conditions générales de vente", checked: false }],
      confirmLabel: 'Confirmer', total: basket.totalInclVat, errors: [], needsPassword: true, customerRefMax: 40,
    }
  }
  async confirmCheckout({ accepted = [], password = '' } = {}) {
    if (!this.prepared) throw new PortalError('Récapitulatif expiré, recommencez la validation.', 409)
    if (password !== 'demo') throw new PortalError('Le portail a refusé la commande (mot de passe incorrect ?). Votre panier est intact.', 422)
    if (!accepted.includes('accept')) throw new PortalError("À accepter : J'accepte les conditions générales de vente", 400)
    this.prepared = null; this.lines = []
    return { url: '/simulé', text: 'Votre commande a bien été enregistrée (simulation).', errors: [], orderNo: 'DEMO-' + Date.now().toString().slice(-6), basketAfter: await this.basket(), success: true }
  }

  async orders() {
    const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10)
    const t = (traveller, from, to, travelDate, price, cls = '02') => ({ product: 'Ticket Toute Heure Adulte(26-64 ans)', type: 'VENTE', orderedBy: 'ALEX DEMO', traveller, quantity: 1, grossPrice: price, class: cls, trip: 'Trajet simple', travelDate, delivery: 'PDF', from, to, via: null, pdfId: 'demo-' + from + travelDate })
    return [
      { orderDate: day(-1), contractType: 'E-Ticketing', contract: 'BEVB', customerRef: 'Projet A', dossier: 'DEMO01AB', totalInclVat: 37.6, status: 'À comptabiliser', tickets: [t('ALEX DEMO', 'LIEGE-GUILLEMINS', 'BRUXELLES-CENTRAL', day(2), 18.8), t('JULIE MARTIN', 'LIEGE-GUILLEMINS', 'BRUXELLES-CENTRAL', day(2), 18.8)] },
      { orderDate: day(-20), contractType: 'E-Ticketing', contract: 'BEVB', customerRef: null, dossier: 'DEMO02CD', totalInclVat: 4.3, status: 'Comptabilisée', tickets: [t('ALEX DEMO', 'GEMBLOUX', 'NAMUR', day(-19), 4.3)] },
    ]
  }
  async ticketPdf() {
    const pdf = '%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 120]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj 4 0 obj<</Length 52>>stream\nBT /F1 18 Tf 20 60 Td (Billet de demonstration) Tj ET\nendstream endobj 5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF'
    return { type: 'application/pdf', body: Buffer.from(pdf) }
  }
}
