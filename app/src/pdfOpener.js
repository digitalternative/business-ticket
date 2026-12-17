// Ouvre le PDF d'un billet dans l'application PDF d'Android (plugin natif PdfOpener).
import { registerPlugin } from '@capacitor/core'

const Plugin = registerPlugin('PdfOpener')

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result).split(',')[1])
  r.onerror = () => reject(r.error)
  r.readAsDataURL(blob)
})

// Rejet avec code 'NO_APP' si aucune application ne sait lire les PDF.
export const openPdf = async (blob, name) => Plugin.open({ data: await toBase64(blob), name })
