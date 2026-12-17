// Transport HTTP natif (app Android) pour bff/portal.js : CapacitorHttp passe par la pile réseau Android,
// sans restriction CORS ; les cookies du portail sont gardés par le gestionnaire de cookies natif de l'app.
import { CapacitorHttp, CapacitorCookies } from '@capacitor/core'

const fromBase64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))

export function nativeTransport() {
  return {
    async send({ url, method = 'GET', headers = {}, form, multipart, binary }) {
      const opts = { url, method, headers: { ...headers }, disableRedirects: true, responseType: binary ? 'arraybuffer' : 'text', connectTimeout: 20000, readTimeout: 60000 }
      if (form) { opts.headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=utf-8'; opts.data = form.toString() }
      if (multipart) { opts.headers['Content-Type'] = 'multipart/form-data'; opts.dataType = 'formData'; opts.data = multipart.map(([key, value]) => ({ key, value: String(value), type: 'string' })) }
      const r = await CapacitorHttp.request(opts)
      const h = {}
      for (const [k, v] of Object.entries(r.headers || {})) h[k.toLowerCase()] = v
      const out = { status: r.status, header: (n) => h[n.toLowerCase()] ?? null }
      if (binary && typeof r.data === 'string' && r.status === 200 && !/text\/html/.test(h['content-type'] || '')) out.bytes = fromBase64(r.data)
      else if (binary) out.bytes = new Uint8Array()
      if (!binary) out.text = typeof r.data === 'string' ? r.data : JSON.stringify(r.data ?? '')
      return out
    },
    clear: () => CapacitorCookies.clearAllCookies().catch(() => {}),
  }
}
