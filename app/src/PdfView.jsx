// Affiche un PDF (billet) page par page avec pdf.js : fonctionne dans le navigateur et dans le WebView Android.
import { useEffect, useRef, useState } from 'react'

export default function PdfView({ blob }) {
  const box = useRef(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    let cancelled = false, task = null
    ;(async () => {
      const pdfjs = await import('pdfjs-dist')
      const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default
      task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) })
      const doc = await task.promise
      const el = box.current
      if (cancelled || !el) return
      el.innerHTML = ''
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n)
        const w = el.clientWidth || 340, base = page.getViewport({ scale: 1 })
        const ratio = window.devicePixelRatio || 1, vp = page.getViewport({ scale: (w / base.width) * ratio })
        const canvas = document.createElement('canvas')
        canvas.width = vp.width; canvas.height = vp.height; canvas.style.width = '100%'
        el.appendChild(canvas)
        await page.render({ canvas, viewport: vp }).promise
        if (cancelled) return
      }
    })().catch((e) => !cancelled && setError(e.message))
    return () => { cancelled = true; task?.destroy() }
  }, [blob])
  return <div className="pdf-view" ref={box}>{error && <p className="note err">PDF illisible : {error}</p>}</div>
}
