// Billets gardés hors ligne : PDF + informations, dans IndexedDB (stockage privé de l'app, exclu des sauvegardes Android).
const DB = 'billetspro', STORE = 'tickets'

const open = () => new Promise((resolve, reject) => {
  const r = indexedDB.open(DB, 1)
  r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'key' })
  r.onsuccess = () => resolve(r.result)
  r.onerror = () => reject(r.error)
})
const run = async (mode, fn) => {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const req = fn(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(req?.result)
    tx.onerror = () => reject(tx.error)
  })
}

// Clé stable d'un billet (les identifiants de PDF du portail changent à chaque session).
export const ticketKey = (t, dossier) => [dossier, t.traveller, t.travelDate, t.from, t.to, t.class].join('|')

export const offline = {
  list: () => run('readonly', (s) => s.getAll()).then((x) => x || []),
  get: (key) => run('readonly', (s) => s.get(key)),
  save: (key, ticket, order, pdf, code) => run('readwrite', (s) => s.put({ key, ticket, order, pdf, code, savedAt: new Date().toISOString() })),
  remove: (key) => run('readwrite', (s) => s.delete(key)),
}
