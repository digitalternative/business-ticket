// Client du portail B2B SNCB (ASP.NET WebForms) : session par cookies + postbacks.
// Chaque instance = une session portail d'un utilisateur. Le mot de passe n'est jamais conservé.
import * as cheerio from 'cheerio'

export const BASE = process.env.PORTAL_BASE || 'https://www.belgianrail.be'
const UA = 'Mozilla/5.0 (compatible; BilletsPro-BFF/0.1)'

export const PATHS = {
  login: '/fr/b2b/Public/Login?ReturnUrl=%2ffr%2fb2b',
  buy: '/fr/b2b/Buy',
  criteria: (contract, product) => `/fr/b2b/Buy/OrderProperties?Contract=${encodeURIComponent(contract)}&Product=${encodeURIComponent(product)}`,
  basket: '/fr/b2b/Buy/ShoppingBasket',
  delivery: '/fr/b2b/Buy/ShoppingBasket/Delivery',
  orders: '/fr/b2b/Reporting/CtolSalesOverview',
}

const P = 'main_0$ContentPlaceHolder$content_0$ProductOrderForm$'
export const F = {
  loginName: 'main_0$LoginNameTextBox',
  loginPassword: 'main_0$PasswordTextBox',
  loginButton: 'main_0$LoginButton',
  contracts: 'main_0$ContentPlaceHolder$content_0$DropDownListContracts',
  cls: P + 'TravelDetail$FieldControl_Class$RadioButtonListControl',
  date: P + 'TravelDetail$FieldControl_StartDate$DateTextBox',
  fromLabel: P + 'TravelDetail$FieldControl_StationRoute$FromStationTextBox',
  fromId: P + 'TravelDetail$FieldControl_StationRoute$HiddenFromStation',
  toLabel: P + 'TravelDetail$FieldControl_StationRoute$ToStationTextBox',
  toId: P + 'TravelDetail$FieldControl_StationRoute$HiddenToStation',
  firstName: P + 'TravelerDetail$FieldControl_TravellerFirstname$TextBoxField',
  lastName: P + 'TravelerDetail$FieldControl_TravellerName$TextBoxField',
  lang: P + 'TravelerDetail$FieldControl_Languages',
  email: P + 'TravelerDetail$FieldControl_TravellerEmail$TextBoxField',
  staffNo: P + 'TravelerDetail$FieldControl_TravellerEmployeeNumber$TextBoxField',
  delivery: P + 'TicketDeliveryDetail$FieldControl_DeliveryMethod$RadioButtonListDeliveryMethod',
  deliveryEmail: P + 'TicketDeliveryDetail$FieldControl_DeliveryEmail$TextBoxField',
  deliveryNrn: P + 'TicketDeliveryDetail$FieldControl_TravellerSocialSecurityNumber$TextBoxField',
  ref1: P + 'CustRef1TextBox',
  ref2: P + 'CustRef2TextBox',
  addButton: 'main_0$ContentPlaceHolder$content_0$AddOrUpdateToShoppingBasketButton',
  empName: 'PageEmployeePicker$NameSearchTextBox',
  empFirstName: 'PageEmployeePicker$FirstNameSearchTextBox',
  empSearch: 'PageEmployeePicker$SearchButton',
  basketPrefix: 'main_0$ContentPlaceHolder$content_0$FullShoppingBasket$',
  deliveryNext: 'main_0$ContentPlaceHolder$content_0$SaveAndNextBtn',
  ordersSearch: 'main_0$ContentPlaceHolder$content_0$CtolSearchForm$',
}
export const DELIVERY = { pdf: '1015', eid: '1025' }

export class PortalError extends Error {
  constructor(message, status = 502) { super(message); this.status = status }
}
export class SessionExpired extends PortalError {
  constructor() { super('Session portail expirée, reconnectez-vous.', 401) }
}

// N° de registre national belge : 11 chiffres, clé = 97 - (9 premiers chiffres mod 97), préfixe 2 pour les naissances >= 2000.
export function validNrn(v) {
  const d = String(v || '').replace(/\D/g, '')
  if (d.length !== 11) return false
  const key = Number(d.slice(9))
  return 97 - (Number(d.slice(0, 9)) % 97) === key || 97 - (Number('2' + d.slice(0, 9)) % 97) === key
}

const clean = (s) => (s || '').replace(/\s+/g, ' ').trim()
const toNum = (s) => (s ? Number(s.replace(/\./g, '').replace(',', '.')) : null)

/* ---------- parsing (fonctions pures, testées dans test/) ---------- */

// Reproduit ce que le navigateur enverrait pour le premier <form> (sans boutons submit).
export function formFields($) {
  const fd = new URLSearchParams()
  $('form').first().find('input, select, textarea').each((_, el) => {
    const $el = $(el), name = $el.attr('name'), type = ($el.attr('type') || '').toLowerCase()
    if (!name || $el.is('[disabled]')) return
    if (['submit', 'button', 'image', 'reset', 'file'].includes(type)) return
    if ((type === 'radio' || type === 'checkbox') && !$el.is('[checked]')) return
    if (el.tagName === 'select') {
      const opt = $el.find('option[selected]').first().length ? $el.find('option[selected]').first() : $el.find('option').first()
      if (opt.length) fd.append(name, opt.attr('value') ?? opt.text())
      return
    }
    if (el.tagName === 'textarea') return fd.append(name, $el.text())
    fd.append(name, $el.attr('value') ?? (type === 'checkbox' || type === 'radio' ? 'on' : ''))
  })
  return fd
}

export function formAction($, currentUrl) {
  const action = $('form').first().attr('action') || ''
  return new URL(action || currentUrl, currentUrl).toString()
}

export const isLoginPage = ($) => $(`[name="${F.loginPassword}"]`).length > 0
export const isLoggedIn = ($) => $('a[href*="SignOutControl"]').length > 0 || /D[ée]connexion/.test($('body').text()) && !isLoginPage($)

export function parseUser($) {
  // Élément le plus profond contenant « Bienvenue, NOM »
  const el = $('*').filter((_, e) => /Bienvenue,/.test($(e).text()) && !$(e).children().toArray().some((c) => /Bienvenue,/.test($(c).text()))).first()
  const welcome = clean(el.text()).match(/Bienvenue,\s*(.+)$/)
  const org = clean($('select[name$="OrganizationDropDownList"] option[selected]').first().text() || $('select[name$="OrganizationDropDownList"] option').first().text())
  return { name: welcome ? clean(welcome[1]) : null, organisation: org || null }
}

export function parseErrors($) {
  const msgs = new Set()
  $('.error, .errorMessage, .validation-summary-errors, .field-validation-error, .failureNotification, span[style*="color:Red"], span[style*="color: red"]').each((_, el) => {
    const $el = $(el)
    if (/display:\s*none/i.test($el.attr('style') || '')) return
    const t = clean($el.text())
    if (t && t.length < 300) msgs.add(t)
  })
  return [...msgs]
}

export function parseContracts($) {
  return $(`select[name="${F.contracts}"] option`).toArray()
    .map((o) => ({ code: $(o).attr('value'), label: clean($(o).text()) }))
    .filter((c) => c.code)
}

const AGE_FILTERS = new Set(['adult', 'youth', 'senior'])
export function parseProducts($) {
  return $('input[type=radio]').toArray()
    .map((r) => {
      const $r = $(r), code = $r.attr('value'), id = $r.attr('id')
      const label = clean(id ? $(`label[for="${id}"]`).text() : '') || clean($r.parent().text())
      return { code, name: label }
    })
    .filter((p) => p.code && !AGE_FILTERS.has(p.code) && /^[0-9A-Z]{4,}$/.test(p.code))
}

export function parseStations(html) {
  const m = html.match(/\$b2bAutocompleteAllowedDepartureStations\s*=\s*(\[[\s\S]*?\]);/)
  if (!m) return []
  try { return JSON.parse(m[1]).map((s) => ({ id: s.id, label: s.label })) } catch { return [] }
}

export function parseEmployees($) {
  return $('[id*="PageEmployeePicker"] tr').toArray()
    .filter((tr) => $(tr).find('input[type=radio]').length)
    .map((tr) => {
      const c = $(tr).find('td').toArray().map((td) => clean($(td).text()))
      // colonnes : [radio, Nom, Prénom, Date de naissance, E-mail, Groupe, Langue] — la date n'est pas renvoyée
      return { lastName: c[1], firstName: c[2], email: c[4], group: c[5] || null, lang: (c[6] || 'fr').toLowerCase() }
    })
}

export function parseBasket($) {
  const text = clean($('body').text())
  const head = text.match(/(\d+)\s+articles?\s*\|?\s*([\d.,]+)\s*€\s*TVA incl/i)
  const lines = []
  $('div.productDetails').each((_, div) => {
    const $div = $(div)
    const guid = ($div.attr('id') || '').match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)?.[0]
    const productCode = ($div.closest('tr.productdetailRow').attr('id') || '').replace(/Table$/, '') || null
    const productName = productCode
      ? clean($(`a[href*="ToggleProductDetails('${productCode}')"]`).first().closest('tr').text()).replace(/\s*\(\d+\)\s*[\d.,]+\s*€.*$/, '') || null
      : null
    $div.find('table.productDetails tr').each((__, tr) => {
      const $tr = $(tr), col = (n) => clean($tr.find(`td.${n}`).text())
      if (!$tr.find('td.col1').length) return
      const route = col('col4').match(/De:\s*(.+?)\s+Vers:\s*(.+)$/i)
      const refs = col('col5').match(/Ref\.\s*1:\s*(.*?)\s*Ref\.\s*2:\s*(.*)$/i)
      const price = col('col8').match(/([\d.,]+)\s*€/)
      const delivery = clean($tr.text()).match(/Mode de livraison:\s*(\w+)/i)
      lines.push({
        guid,
        productCode,
        productName,
        traveller: col('col1'),
        class: col('col2').match(/Classe\s*:\s*(\d+)/i)?.[1] || null,
        date: col('col3').match(/(\d{2}\/\d{2}\/\d{4})/)?.[1] || null,
        from: route?.[1] || null,
        to: route?.[2] || null,
        ref1: refs && refs[1] !== '/' ? refs[1] : null,
        ref2: refs && refs[2] !== '/' ? refs[2] : null,
        priceExclVat: price ? toNum(price[1]) : null,
        delivery: delivery ? delivery[1].toUpperCase() : null,
      })
    })
  })
  return {
    count: head ? Number(head[1]) : lines.length,
    totalInclVat: head ? toNum(head[2]) : null,
    lines,
  }
}

const NOISE = /PageEmployeePicker|HeaderControl|OrganisationPicker|CondensedShoppingBasket|__VIEWSTATE|__EVENT|__LASTFOCUS/
const PRIMARY = /confirm|commander|valider|bestel|order|acheter|payer|terminer|finali/i
const SECONDARY = /pr[ée]c[ée]dent|retour|annuler|modifier|supprimer|vers panier|chercher|fermer|imprimer|close|print|vider/i
// Boutons de fenêtres surgissantes (dialogues jQuery UI, pop-ins) : jamais des boutons d'étape.
const IN_POPUP = '[class*="pop"], [class*="dialog"], [class*="modal"], [id*="Dialog"], [style*="display:none"], [style*="display: none"]'

// Texte utile de la page : entre le fil d'étapes et le pied de page / bandeau cookies.
export function contentText($) {
  const $c = $('body').clone(); $c.find('script, style, noscript').remove()
  const t = clean($c.text())
  const i = t.lastIndexOf('5. Confirmation')
  let out = i >= 0 ? t.slice(i + '5. Confirmation'.length) : t
  out = out.split(/Information sur l'utilisation de cookies|Vos contacts|Conditions générales Business Portal/)[0]
  return clean(out).slice(0, 3000)
}

// Décrit une étape (Livraison, Confirmation…) : cases à cocher, boutons, total.
export function parseStep($) {
  const checkboxes = $('form input[type=checkbox]').toArray()
    .filter((el) => !NOISE.test($(el).attr('name') || ''))
    .map((el) => {
      const $el = $(el), id = $el.attr('id')
      return { name: $el.attr('name'), value: $el.attr('value') || 'on', checked: $el.is('[checked]'), label: clean((id && $(`label[for="${id}"]`).text()) || $el.parent().text()).slice(0, 300) }
    })
  const buttons = $('form input[type=submit], form button[type=submit], form button:not([type])').toArray()
    .filter((el) => $(el).attr('name') && !NOISE.test($(el).attr('name')) && !$(el).closest(IN_POPUP).length)
    .map((el) => ({ kind: 'submit', name: $(el).attr('name'), label: clean($(el).attr('value') || $(el).text()) }))
  $('a[href*="__doPostBack"]').each((_, a) => {
    const target = ($(a).attr('href') || '').match(/__doPostBack\('([^']+)'/)?.[1]
    if (target && /content_0/.test(target) && !NOISE.test(target) && !$(a).closest(IN_POPUP).length) buttons.push({ kind: 'postback', name: target, label: clean($(a).text()) })
  })
  // Étape Confirmation du portail : le bouton « Confirmer » (#triggerCommit) lance un appel JavaScript
  // (Handler/B2BOrder.ashx) et non un envoi de formulaire.
  const commit = $('#triggerCommit')
  if (commit.length) buttons.push({ kind: 'ajax-commit', name: 'triggerCommit', label: clean(commit.attr('value') || 'Confirmer') })
  // Champs de l'étape Confirmation : mot de passe du portail (obligatoire), référence client (40 car.).
  const needsPassword = $('#Password').length > 0
  const customerRefMax = $('#CustomerReference').length ? Number($('#CustomerReference').attr('maxlength')) || 40 : 0
  const checkoutUrl = $('#checkoutUrl').attr('value') || null
  const primary = buttons.find((b) => b.kind === 'ajax-commit')
    || buttons.find((b) => PRIMARY.test(b.label) && !SECONDARY.test(b.label))
    || buttons.find((b) => /SaveAndNext|Confirm|Order|Finish|Next/i.test(b.name) && !SECONDARY.test(b.label))
  const total = clean($('body').text()).match(/Total[^0-9€]{0,40}([\d.]+,\d{2})\s*€/i)
  return { text: contentText($), checkboxes, buttons, primary: primary || null, total: total ? toNum(total[1]) : null, errors: parseErrors($), needsPassword, customerRefMax, checkoutUrl }
}

/* ---------- commandes / billets achetés ---------- */
const dmy = (iso) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}` }
const iso = (d) => (d && /^\d{2}\/\d{2}\/\d{4}$/.test(d) ? d.split('/').reverse().join('-') : null)
const slash = (v) => (v && v !== '/' ? v : null)

// Liste « Commandes E-Ticketing » : une ligne par commande + bouton de détail.
export function parseOrders($) {
  return $('input[name*="SalesRepeater"][name$="ShowDetailsButton"]').toArray().map((b) => {
    const c = $(b).closest('tr').find('td').toArray().map((td) => clean($(td).text()))
    return {
      detailsButton: $(b).attr('name'),
      orderDate: iso(c[1]), contractType: c[2], contract: c[3], customerRef: c[4] || null,
      dossier: c[5], totalInclVat: toNum((c[6] || '').match(/([\d.,]+)/)?.[1]), status: c[7] || null,
    }
  })
}

// Détail d'une commande : tableaux clé/valeur ; un nouveau « Produit » = un nouveau billet.
// Chaque ligne de commande a son bloc div.salesDetails (dans l'ordre des lignes) ; le portail garde
// ouverts les détails déjà dépliés : il faut donc lire le bloc de la ligne cliquée (index), pas le premier rempli.
export function parseOrderDetails($, index) {
  const all = $('div.salesDetails')
  const box = index != null ? all.eq(index) : all.filter((_, d) => $(d).find('table').length > 0).first()
  const tickets = []
  let cur = null
  // Le détail est un tableau englobant (3 cellules) contenant des tableaux clé/valeur :
  // on ne lit que les lignes qui ne contiennent pas elles-mêmes de tableau, une seule fois chacune.
  box.find('tr').filter((_, tr) => $(tr).find('table').length === 0).each((_, tr) => {
    const cells = $(tr).children('td, th').toArray()
    if (cells.length < 2) return
    const key = clean($(cells[0]).text()), $val = $(cells[1]), val = clean($val.text())
    if (!key) return
    if (key === 'Produit') { cur = { raw: {} }; tickets.push(cur) }
    if (!cur) return
    cur.raw[key] = val
    const href = $val.find('a[href*="TicketDownload"]').attr('href')
    if (href) cur.downloadHref = href
  })
  return tickets.map(({ raw: r, downloadHref }) => ({
    product: r['Produit'] || null, type: r['Type'] || null, orderedBy: r["Donneur d'ordre"] || null,
    traveller: r['Voyageur'] || null, quantity: Number(r['Nombre']) || 1,
    grossPrice: toNum((r['Prix brut'] || '').match(/([\d.,]+)/)?.[1]), class: r['Classe'] || null,
    trip: r['Trajet'] || null, travelDate: iso(r['Le']), delivery: r['Mode de livraison'] || null,
    from: slash(r['Départ']), to: slash(r['Fin']), via: slash(r['Via']), downloadHref: downloadHref || null,
  }))
}

/* ---------- client HTTP avec cookies ---------- */

// Transport HTTP : envoie une requête sans suivre les redirections et gère les cookies du portail.
// - Node (BFF) : fetch + bocal à cookies en mémoire (une instance par session).
// - App Android : HTTP natif de Capacitor (src/nativeTransport.js), cookies gardés par Android.
// send({ url, method, headers, form: URLSearchParams, multipart: [[clé, valeur]], binary }) →
//   { status, header(name), text, bytes }
export function nodeTransport() {
  const jar = new Map()
  const store = (res) => {
    for (const c of res.headers.getSetCookie?.() || []) {
      const [pair, ...attrs] = c.split(';')
      const i = pair.indexOf('=')
      const name = pair.slice(0, i).trim(), value = pair.slice(i + 1).trim()
      const expired = attrs.some((a) => /expires=/i.test(a) && new Date(a.split('=')[1]) < new Date())
      if (!value || expired) jar.delete(name)
      else jar.set(name, value)
    }
  }
  return {
    async send({ url, method = 'GET', headers = {}, form, multipart, binary }) {
      let body
      if (form) { body = form.toString(); headers = { ...headers, 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' } }
      if (multipart) { body = new FormData(); for (const [k, v] of multipart) body.append(k, v) }
      if (jar.size) headers = { ...headers, Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }
      const res = await fetch(url, { method, headers, body, redirect: 'manual' })
      store(res)
      const out = { status: res.status, header: (n) => res.headers.get(n) }
      if (binary) out.bytes = new Uint8Array(await res.arrayBuffer())
      else out.text = await res.text()
      return out
    },
    clear() { jar.clear() },
  }
}

export class PortalClient {
  constructor({ transport } = {}) {
    this.http = transport || nodeTransport()
    this.stationsCache = new Map()
    this.queue = Promise.resolve()
  }

  // Les postbacks d'une même session doivent être séquentiels (état serveur ASP.NET).
  run(fn) {
    const p = this.queue.then(fn, fn)
    this.queue = p.catch(() => {})
    return p
  }

  async request(path, { method = 'GET', body } = {}) {
    let url = new URL(path, BASE).toString()
    for (let i = 0; i < 10; i++) {
      const res = await this.http.send({
        url, method,
        headers: { 'User-Agent': UA, Accept: 'text/html', 'Accept-Language': 'fr-BE,fr;q=0.9', ...(body ? { Origin: BASE, Referer: url } : {}) },
        form: body || undefined,
      })
      if (res.status >= 300 && res.status < 400 && res.header('location')) {
        url = new URL(res.header('location'), url).toString()
        // Jamais de cookies du portail vers un autre domaine.
        if (new URL(url).origin !== new URL(BASE).origin) throw new PortalError('Redirection inattendue hors du portail.', 502)
        method = 'GET'; body = undefined
        continue
      }
      if (res.status >= 400) throw new PortalError(`Portail : HTTP ${res.status}`)
      return { url, html: res.text, $: cheerio.load(res.text) }
    }
    throw new PortalError('Portail : trop de redirections')
  }

  async binary(href, base) {
    const url = new URL(href, base).toString()
    if (new URL(url).origin !== new URL(BASE).origin) throw new PortalError('URL de billet inattendue', 400)
    const res = await this.http.send({ url, headers: { 'User-Agent': UA }, binary: true })
    if (res.status !== 200) throw new PortalError(`Billet indisponible (HTTP ${res.status})`, 502)
    const type = res.header('content-type') || ''
    if (/text\/html/.test(type)) throw new SessionExpired()
    return { type, body: res.bytes }
  }

  async page(path) {
    const r = await this.request(path)
    if (isLoginPage(r.$)) throw new SessionExpired()
    return r
  }

  async postback(page, overrides = {}, { eventTarget = '', submit } = {}) {
    const fd = formFields(page.$)
    for (const [k, v] of Object.entries(overrides)) fd.set(k, v ?? '')
    fd.set('__EVENTTARGET', eventTarget)
    fd.set('__EVENTARGUMENT', '')
    if (submit) fd.set(submit[0], submit[1])
    const r = await this.request(formAction(page.$, page.url), { method: 'POST', body: fd })
    if (isLoginPage(r.$) && !overrides[F.loginPassword]) throw new SessionExpired()
    return r
  }

  /* ---------- opérations métier ---------- */

  // Garde la session du portail active (« Rester connecté ») : une page légère suffit à repousser son expiration.
  keepAlive() {
    return this.run(async () => { await this.page(PATHS.buy); return true })
  }

  login(username, password) {
    return this.run(async () => {
      const page = await this.request(PATHS.login)
      if (!isLoginPage(page.$)) throw new PortalError('Page de connexion du portail introuvable')
      const r = await this.postback(page, { [F.loginName]: username, [F.loginPassword]: password }, { submit: [F.loginButton, 'Accéder au compte'] })
      if (isLoginPage(r.$) || !isLoggedIn(r.$)) {
        const errs = parseErrors(r.$)
        throw new PortalError(errs[0] || 'Identifiant ou mot de passe incorrect.', 401)
      }
      return parseUser(r.$)
    })
  }

  logout() {
    return this.run(async () => {
      try {
        const page = await this.page(PATHS.buy)
        await this.postback(page, {}, { eventTarget: 'HeaderControl$SignOutControl$LogoutButton' })
      } catch { /* session déjà morte : rien à faire */ }
      this.http.clear?.()
    })
  }

  contracts() {
    return this.run(async () => parseContracts((await this.page(PATHS.buy)).$))
  }

  products(contract) {
    return this.run(async () => parseProducts((await this.page(`${PATHS.buy}?Contract=${encodeURIComponent(contract)}`)).$))
  }

  async stations(contract, product) {
    const key = `${contract}/${product}`
    if (!this.stationsCache.has(key)) {
      const { html } = await this.page(PATHS.criteria(contract, product))
      this.stationsCache.set(key, parseStations(html))
    }
    return this.stationsCache.get(key)
  }

  employees({ contract, product, lastName = '', firstName = '' }) {
    return this.run(async () => {
      const page = await this.page(PATHS.criteria(contract, product))
      const r = await this.postback(page, { [F.empName]: lastName, [F.empFirstName]: firstName }, { submit: [F.empSearch, 'Chercher'] })
      return parseEmployees(r.$)
    })
  }

  // Ajoute UNE ligne (un voyageur) au panier.
  addLine(o) {
    return this.run(async () => {
      const eid = o.delivery === 'eid'
      const nrn = String(o.traveller.nrn || '').replace(/\D/g, '')
      if (eid && !validNrn(nrn)) throw new PortalError('N° de registre national invalide pour la carte eID.', 400)
      const stations = await this.stations(o.contract, o.product)
      const from = stations.find((s) => s.id === o.fromId), to = stations.find((s) => s.id === o.toId)
      if (!from || !to) throw new PortalError('Gare non autorisée pour ce produit.', 400)
      const [y, m, d] = o.date.split('-')

      let page = await this.page(PATHS.criteria(o.contract, o.product))
      // Le choix du mode de livraison déclenche un postback qui fait apparaître ses champs
      // (PDF : e-mail de livraison ; eID : n° de registre national).
      const method = eid ? DELIVERY.eid : DELIVERY.pdf
      page = await this.postback(page, { [F.delivery]: method }, { eventTarget: `${F.delivery}$${eid ? 1 : 0}` })

      const r = await this.postback(page, {
        [F.cls]: o.firstClass ? '01' : '02',
        [F.date]: `${d}/${m}/${y}`,
        [F.fromLabel]: from.label, [F.fromId]: from.id,
        [F.toLabel]: to.label, [F.toId]: to.id,
        [F.firstName]: o.traveller.firstName,
        [F.lastName]: o.traveller.lastName,
        [F.lang]: (o.traveller.lang || 'fr').toLowerCase(),
        [F.email]: o.traveller.email,
        [F.staffNo]: o.traveller.staffNo || '',
        [F.delivery]: method,
        ...(eid ? { [F.deliveryNrn]: nrn } : { [F.deliveryEmail]: o.traveller.email }),
        [F.ref1]: o.ref1 || '', [F.ref2]: o.ref2 || '',
      }, { submit: [F.addButton, 'Ajouter à votre panier'] })

      if (!/Votre commande est ajout/i.test(r.html)) {
        const errs = parseErrors(r.$)
        throw new PortalError(errs.join(' · ') || "Le portail a refusé l'ajout au panier.", 422)
      }
    })
  }

  basket() {
    return this.run(async () => parseBasket((await this.page(PATHS.basket)).$))
  }

  deleteLine(guid) {
    if (!/^[0-9a-f-]{36}$/i.test(guid)) return Promise.reject(new PortalError('Identifiant de ligne invalide', 400))
    return this.run(async () => {
      const page = await this.page(PATHS.basket)
      if (!parseBasket(page.$).lines.some((l) => l.guid === guid)) throw new PortalError('Ligne introuvable dans le panier', 404)
      const r = await this.postback(page, {
        [F.basketPrefix + 'HiddenDeleteItemsType']: 'DeleteOrderLines',
        [F.basketPrefix + 'HiddenOrderlineGuid']: guid,
      }, { submit: [F.basketPrefix + 'DeleteItemsButton', 'Supprimer'] })
      return parseBasket(r.$)
    })
  }

  /* ---------- finalisation : préparer puis confirmer ---------- */

  // Valide l'étape Livraison et renvoie le contenu de l'étape Confirmation (rien n'est encore commandé).
  prepareCheckout() {
    return this.run(async () => {
      const basket = parseBasket((await this.page(PATHS.basket)).$)
      if (!basket.lines.length) throw new PortalError('Le panier est vide.', 400)
      const delivery = await this.page(PATHS.delivery)
      const r = await this.postback(delivery, {}, { submit: [F.deliveryNext, 'Suivant'] })
      const step = parseStep(r.$)
      logStructure('confirmation', r.url, step)
      if (step.errors.length && !step.primary) throw new PortalError(step.errors.join(' · '), 422)
      if (!step.primary) throw new PortalError("Bouton de confirmation introuvable sur la page du portail (voir journal du BFF).", 502)
      this.checkout = { page: r, step, at: Date.now(), basket }
      return { basket, url: new URL(r.url).pathname, ...publicStep(step) }
    })
  }

  // Soumet la confirmation finale : commande réelle.
  confirmCheckout({ accepted = [], password = '', customerReference = '' } = {}) {
    return this.run(async () => {
      const c = this.checkout
      if (!c || Date.now() - c.at > 10 * 60 * 1000) throw new PortalError('Récapitulatif expiré, recommencez la validation.', 409)
      const missing = c.step.checkboxes.filter((cb) => !cb.checked && !accepted.includes(cb.name))
      if (missing.length) throw new PortalError(`À accepter : ${missing.map((m) => m.label || m.name).join(' · ')}`, 400)
      const overrides = Object.fromEntries(c.step.checkboxes.filter((cb) => accepted.includes(cb.name)).map((cb) => [cb.name, cb.value]))
      const b = c.step.primary
      if (b.kind === 'ajax-commit') {
        if (c.step.needsPassword && !password) throw new PortalError('Mot de passe du portail requis pour confirmer la commande.', 400)
        this.checkout = null
        return this.commitBasket(c, { password, customerReference })
      }
      if (b.kind !== 'submit' && b.kind !== 'postback') throw new PortalError('Bouton de validation non pris en charge. Rien n\'a été commandé.', 501)
      this.checkout = null
      const r = await this.postback(c.page, overrides, b.kind === 'submit' ? { submit: [b.name, b.label] } : { eventTarget: b.name })
      const step = parseStep(r.$)
      logStructure('résultat', r.url, step)
      const after = await this.page(PATHS.basket).then((p) => parseBasket(p.$)).catch(() => null)
      // N° de commande : doit contenir au moins un chiffre (évite « livr-aison », etc.).
      const orderNo = step.text.match(/(?:n°\s*de\s*commande|order\s*(?:no|number)|bestelnummer|dossier)\D{0,15}\b([A-Z0-9-]*\d[A-Z0-9-]{3,})\b/i)?.[1] || null
      return { url: new URL(r.url).pathname, text: step.text, errors: step.errors, orderNo, basketAfter: after, success: !step.errors.length && (after ? after.lines.length === 0 : true) }
    })
  }

  // Validation finale, comme le bouton « Confirmer » du portail (script.js → commitShoppingBasket) :
  // POST Handler/B2BOrder.ashx?action=commitshoppingbasket → en-tête « location » = id du traitement,
  // puis GET ?action=status&type=commit&jobId=… jusqu'à status = committed, puis page Confirmation.
  async commitBasket(c, { password, customerReference }) {
    const handler = new URL('/Handler/B2BOrder.ashx', BASE)
    const headers = { 'User-Agent': UA, 'X-Requested-With': 'XMLHttpRequest', Origin: BASE, Referer: c.page.url, Accept: 'application/json, text/javascript, */*' }
    const res = await this.http.send({
      url: `${handler}?action=commitshoppingbasket`, method: 'POST', headers,
      multipart: [['action', 'CommitShoppingBasket'], ['customerReference', customerReference || ''], ['password', password || '']],
    })
    const body = res.text || ''
    console.log(`[checkout:commit] HTTP ${res.status} | location: ${res.header('location') ? 'oui' : 'non'} | corps: ${body.length} car.`)
    if (res.status < 200 || res.status >= 300) {
      this.checkout = { ...c, at: Date.now() } // refus (mot de passe…) : on peut réessayer sans refaire le récapitulatif
      let msg = null; try { const j = JSON.parse(body); msg = j.message || j.error || j.Message || null } catch {}
      throw new PortalError(`Le portail a refusé la commande${msg ? ` : ${String(msg).slice(0, 200)}` : ' (mot de passe incorrect ?)'}. Votre panier est intact.`, 422)
    }
    const jobId = res.header('location')

    let status = null
    if (jobId) {
      let missed = 0
      for (let i = 0; i < 40 && status !== 'committed'; i++) {
        await new Promise((r) => setTimeout(r, 3000))
        try {
          const s = await this.http.send({ url: `${handler}?action=status&type=commit&jobId=${encodeURIComponent(jobId)}&_=${Date.now()}`, headers })
          const j = JSON.parse(s.text)
          if (j.status !== status) console.log(`[checkout:statut] ${String(j.status).slice(0, 40)}`)
          status = j.status; missed = 0
        } catch { if (++missed >= 20) break }
      }
    }

    const confirmation = status === 'committed' && c.step.checkoutUrl ? await this.page(c.step.checkoutUrl).catch(() => null) : null
    const step = confirmation ? parseStep(confirmation.$) : null
    if (confirmation) logStructure('confirmée', confirmation.url, step)
    const after = await this.page(PATHS.basket).then((p) => parseBasket(p.$)).catch(() => null)
    const text = step?.text || (status === 'committed' ? 'Commande enregistrée par le portail.' : 'Le portail traite encore la commande : vérifiez « Mes billets » dans quelques minutes avant de réessayer.')
    const orderNo = text.match(/(?:n°\s*de\s*commande|order\s*(?:no|number)|bestelnummer|dossier)\D{0,15}\b([A-Z0-9-]*\d[A-Z0-9-]{3,})\b/i)?.[1] || null
    return { url: confirmation ? new URL(confirmation.url).pathname : null, text, errors: step?.errors || [], orderNo, status, basketAfter: after, success: status === 'committed' }
  }

  /* ---------- billets achetés ---------- */

  // Commandes E-Ticketing entre deux dates (AAAA-MM-JJ), avec le détail (et le lien PDF) de chaque billet.
  orders({ from, to }) {
    return this.run(async () => {
      const page = await this.page(PATHS.orders)
      const box = `${F.ordersSearch}ContractsListBox`
      const contracts = page.$(`select[name="${box}"] option`).toArray().map((o) => page.$(o).attr('value')).filter(Boolean)
      const fd = formFields(page.$)
      fd.delete(box)
      contracts.forEach((c) => fd.append(box, c))
      fd.set(`${F.ordersSearch}SalesDateFromTextBox`, dmy(from))
      fd.set(`${F.ordersSearch}SalesDateUntilTextBox`, dmy(to))
      fd.set(`${F.ordersSearch}SearchButton`, 'Chercher')
      fd.set('__EVENTTARGET', ''); fd.set('__EVENTARGUMENT', '')
      const list = await this.request(formAction(page.$, page.url), { method: 'POST', body: fd })
      if (isLoginPage(list.$)) throw new SessionExpired()
      const errors = parseErrors(list.$)
      const orders = parseOrders(list.$)
      if (!orders.length && errors.length) throw new PortalError(errors.join(' · '), 422)

      this.downloads ??= new Map()
      for (const [i, o] of orders.entries()) {
        // Le détail s'ouvre par un bouton image : on rejoue le clic (coordonnées .x/.y).
        const dfd = formFields(list.$)
        dfd.set(`${o.detailsButton}.x`, '5'); dfd.set(`${o.detailsButton}.y`, '5')
        dfd.set('__EVENTTARGET', ''); dfd.set('__EVENTARGUMENT', '')
        const det = await this.request(formAction(list.$, list.url), { method: 'POST', body: dfd })
        o.tickets = parseOrderDetails(det.$, i).map((t) => {
          const { downloadHref, ...pub } = t
          if (downloadHref) {
            // Identifiant stable (même billet → même id) : un rechargement de la liste n'invalide pas les ids déjà affichés.
            this.pdfIds ??= new Map()
            if (!this.pdfIds.has(downloadHref)) this.pdfIds.set(downloadHref, globalThis.crypto.randomUUID())
            const id = this.pdfIds.get(downloadHref)
            this.downloads.set(id, { href: downloadHref, base: det.url })
            pub.pdfId = id
          }
          return pub
        })
        delete o.detailsButton
      }
      return orders
    })
  }

  ticketPdf(id) {
    return this.run(async () => {
      const d = this.downloads?.get(id)
      if (!d) throw new PortalError('Billet inconnu : rechargez la liste.', 404)
      return this.binary(d.href, d.base)
    })
  }
}

const publicStep = (s) => ({ text: s.text, checkboxes: s.checkboxes.map(({ name, label, checked }) => ({ name, label, checked })), confirmLabel: s.primary?.label, total: s.total, errors: s.errors, needsPassword: !!s.needsPassword, customerRefMax: s.customerRefMax || 0 })

// Journal de structure (noms de champs et libellés de boutons uniquement, pas de valeurs) pour ajuster les parseurs.
function logStructure(what, url, step) {
  console.log(`[checkout:${what}] ${new URL(url).pathname} | boutons: ${step.buttons.map((b) => `${b.kind}:${b.name.split('$').slice(-2).join('$')}="${b.label}"`).join(', ') || '—'} | principal: ${step.primary?.label || '—'} | cases: ${step.checkboxes.map((c) => c.name.split('$').slice(-2).join('$')).join(', ') || '—'} | erreurs: ${step.errors.length}`)
}