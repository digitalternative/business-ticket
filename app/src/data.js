// Données de référence (contrat, produits, gares de secours).
// Contrat, libellés et codes produits relevés sur le portail B2B (étape « Choix produit »).
// Gares : chargées depuis l'API publique iRail (mêmes codes UIC que le portail), liste locale en secours.

export const CONTRACT = { code: 'BEVB', label: 'E-Ticketing' }

export const PRODUCTS = [
  { code: '100Q20', name: 'Ticket Toute Heure Adulte (26-64 ans)', period: 'any', trainPlus: false, reduced: false },
  { code: '100Q22', name: 'Ticket Toute Heure Adulte (26-64 ans) Train+', period: 'any', trainPlus: true, reduced: false },
  { code: '100Q23', name: 'Ticket Heures Creuses Adulte (26-64 ans) Train+', period: 'offpeak', trainPlus: true, reduced: false },
  { code: '100Q21', name: 'Ticket Week-end Adulte (26-64 ans)', period: 'weekend', trainPlus: false, reduced: false },
  { code: '100Q24', name: 'Ticket Week-end Adulte (26-64 ans) Train+', period: 'weekend', trainPlus: true, reduced: false },
  { code: '100Q50', name: 'Ticket Toute Heure Intervention Majorée', period: 'any', trainPlus: false, reduced: true },
  { code: '100Q52', name: 'Ticket Toute Heure Intervention Majorée Train+', period: 'any', trainPlus: true, reduced: true },
  { code: '100Q53', name: 'Ticket Heures Creuses Intervention Majorée Train+', period: 'offpeak', trainPlus: true, reduced: true },
  { code: '100Q93', name: 'Ticket Week-end Intervention Majorée', period: 'weekend', trainPlus: false, reduced: true },
  { code: '100Q54', name: 'Ticket Week-end Intervention Majorée Train+', period: 'weekend', trainPlus: true, reduced: true },
]

export const SUPPLEMENTS = [
  { code: '110800', name: 'Supplément vers Brussels Airport', price: 6.6 },
  { code: '110700', name: 'Supplément de Brussels Airport', price: 6.6 },
]

export const PERIODS = [
  { id: 'any', label: 'Toute heure' },
  { id: 'offpeak', label: 'Heures creuses' },
  { id: 'weekend', label: 'Week-end' },
]

// Coordonnées approx. pour estimer un prix indicatif.
export const STATIONS = [
  ['Bruxelles-Central', 50.845, 4.357], ['Bruxelles-Midi', 50.836, 4.336], ['Bruxelles-Nord', 50.86, 4.362],
  ['Bruxelles-Luxembourg', 50.839, 4.373], ['Brussels Airport-Zaventem', 50.898, 4.482],
  ['Anvers-Central', 51.217, 4.421], ['Gand-Saint-Pierre', 51.036, 3.71], ['Liège-Guillemins', 50.624, 5.567],
  ['Namur', 50.468, 4.862], ['Charleroi-Central', 50.405, 4.438], ['Mons', 50.453, 3.942],
  ['Louvain', 50.881, 4.716], ['Louvain-la-Neuve', 50.67, 4.616], ['Ottignies', 50.674, 4.57],
  ['Malines', 51.017, 4.483], ['Bruges', 51.197, 3.217], ['Ostende', 51.228, 2.926],
  ['Hasselt', 50.931, 5.327], ['Arlon', 49.678, 5.81], ['Tournai', 50.613, 3.397],
  ['Wavre', 50.716, 4.606], ['Nivelles', 50.598, 4.329], ['Verviers-Central', 50.588, 5.857],
  ['Courtrai', 50.825, 3.264], ['Gembloux', 50.57, 4.691], ['La Louvière-Centre', 50.479, 4.186],
].map(([name, lat, lon]) => ({ name, lat, lon, uic: null }))

export const LANGS = { fr: 'Français', nl: 'Néerlandais', en: 'Anglais', de: 'Allemand' }

function km(a, b) {
  const R = 6371, toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h)) * 1.25 // facteur détour rail
}

// Prix estimé TVAC (barème approché) — le vrai prix vient du panier du portail (via le BFF).
export function estimatePrice({ from, to, product, firstClass }) {
  const a = STATIONS.find((s) => s.name === from), b = STATIONS.find((s) => s.name === to)
  if (!a || !b || !product) return null
  // Calé sur un prix réel du portail : Liège-Guillemins → Bruxelles-Central, 2e, Toute heure = 17,74 € HTVA / 18,80 € TVAC
  let p = Math.max(2.6, Math.min(26.8, 2.6 + km(a, b) * 0.147))
  if (product.period === 'weekend') p *= 0.75
  if (product.period === 'offpeak') p *= 0.85
  if (product.reduced) p *= 0.5
  if (firstClass) p *= 1.54
  if (product.trainPlus) p += 2.1
  return Math.round(p * 10) / 10
}

export function suggestPeriod(dateStr) {
  const d = new Date(dateStr + 'T12:00')
  const day = d.getDay()
  return day === 0 || day === 6 ? 'weekend' : 'any'
}

export function findProduct({ period, trainPlus, reduced }) {
  return (
    PRODUCTS.find((p) => p.period === period && p.trainPlus === trainPlus && p.reduced === reduced) ||
    null
  )
}

// --- Données réelles via iRail (https://docs.irail.be) ---
const IRAIL = 'https://api.irail.be/v1'

// UIC iRail « 008813003 » <-> identifiant portail B2B « 0108813003 »
export const toB2bStationId = (uic) => (uic ? '01' + uic.slice(1) : null)

export async function loadStations() {
  const r = await fetch(`${IRAIL}/stations/?format=json&lang=fr`, { headers: { Accept: 'application/json' } })
  if (!r.ok) throw new Error('iRail stations ' + r.status)
  const { station } = await r.json()
  const list = station
    .filter((s) => s.id.startsWith('BE.NMBS.0088')) // gares belges uniquement
    .map((s) => ({ name: s.name, lat: +s.locationY, lon: +s.locationX, uic: s.id.slice(8) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
  STATIONS.splice(0, STATIONS.length, ...list)
  return list.length
}

export async function loadConnections(fromName, toName, date) {
  const a = STATIONS.find((s) => s.name === fromName), b = STATIONS.find((s) => s.name === toName)
  if (!a?.uic || !b?.uic) return []
  const [y, m, d] = date.split('-')
  const isToday = date === new Date().toISOString().slice(0, 10)
  const qs = new URLSearchParams({ from: a.uic, to: b.uic, format: 'json', lang: 'fr', results: '4', date: d + m + y.slice(2) })
  if (!isToday) qs.set('time', '0700')
  const r = await fetch(`${IRAIL}/connections/?${qs}`, { headers: { Accept: 'application/json' } })
  if (!r.ok) return []
  const { connection = [] } = await r.json()
  return connection.map((c) => ({
    dep: new Date(c.departure.time * 1000),
    arr: new Date(c.arrival.time * 1000),
    delay: Math.round((+c.departure.delay || 0) / 60),
    vehicle: c.departure.vehicleinfo?.shortname,
    platform: c.departure.platform,
    changes: +(c.vias?.number || 0),
    duration: Math.round(c.duration / 60),
  }))
}
