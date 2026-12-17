// Code-barres du billet (Aztec, norme UIC des billets de train) extrait du PDF de la SNCB.
// Le PDF contient le code sous forme d'image carrée (100×100 px) : on la reprend telle quelle, sans perte,
// pour l'afficher en grand. Pas besoin de réseau : marche aussi sur un billet téléchargé.
const pdfjsLib = async () => {
  const pdfjs = await import('pdfjs-dist')
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  return pdfjs
}

const toCanvas = (im) => {
  const c = document.createElement('canvas')
  c.width = im.width; c.height = im.height
  const x = c.getContext('2d')
  if (im.bitmap) { x.drawImage(im.bitmap, 0, 0); return c }
  const d = x.createImageData(im.width, im.height), src = im.data, n = im.width * im.height
  if (src.length === n * 4) d.data.set(src)
  else if (src.length === n * 3) for (let i = 0; i < n; i++) { d.data.set([src[i * 3], src[i * 3 + 1], src[i * 3 + 2], 255], i * 4) }
  else { // 1 bit par pixel
    const bpr = Math.ceil(im.width / 8)
    for (let y = 0; y < im.height; y++) for (let k = 0; k < im.width; k++) {
      const v = (src[y * bpr + (k >> 3)] >> (7 - (k & 7))) & 1 ? 255 : 0
      d.data.set([v, v, v, 255], (y * im.width + k) * 4)
    }
  }
  x.putImageData(d, 0, 0)
  return c
}

// Une image de code-barres : carrée, petite, et presque uniquement noire et blanche.
const looksLikeCode = (c) => {
  const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height)
  let bw = 0, dark = 0
  for (let i = 0; i < data.length; i += 4) {
    const v = (data[i] + data[i + 1] + data[i + 2]) / 3
    if (v < 60 || v > 195) bw++
    if (v < 128) dark++
  }
  const n = data.length / 4
  return bw / n > 0.95 && dark / n > 0.2 && dark / n < 0.8
}

// Renvoie une image PNG (data URL) du code, ou null si le PDF n'en contient pas.
export async function extractBarcode(blob) {
  const pdfjs = await pdfjsLib()
  const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) })
  try {
    const doc = await task.promise
    const page = await doc.getPage(1)
    const ops = await page.getOperatorList()
    const ids = ops.fnArray.flatMap((f, i) => (f === pdfjs.OPS.paintImageXObject ? [ops.argsArray[i][0]] : []))
    for (const id of ids) {
      const im = await new Promise((resolve) => page.objs.get(id, resolve))
      if (!im || Math.abs(im.width - im.height) > 2 || im.width > 600) continue
      const c = toCanvas(im)
      if (looksLikeCode(c)) return c.toDataURL('image/png')
    }
    return null
  } finally { await task.destroy() }
}
