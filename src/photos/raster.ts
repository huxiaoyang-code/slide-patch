export const maxPhotoEdge = 1600
export const maxPhotoBytes = 1024 * 1024

type Raster = { type: 'image/jpeg' | 'image/png' | 'image/webp'; width: number; height: number }

// JPEG segments before the scan can include large APP/EXIF blocks. Step by
// segment length, never mistake an embedded thumbnail for the main frame.
function jpeg(view: DataView): Raster | undefined {
  let frame: Raster | undefined
  for (let at = 2; at + 4 <= view.byteLength;) {
    if (view.getUint8(at++) !== 0xff) return
    const marker = view.getUint8(at++)
    if (marker === 0xff) { at--; continue }
    const length = view.getUint16(at)
    if (length < 2 || at + length >= view.byteLength) return
    if (marker === 0xda) return length >= 8 && length === 6 + 2 * view.getUint8(at + 2) ? frame : undefined
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (frame || length < 11 || length !== 8 + 3 * view.getUint8(at + 7)) return
      frame = { type: 'image/jpeg', width: view.getUint16(at + 5), height: view.getUint16(at + 3) }
    }
    at += length
  }
}

function webp(view: DataView): Raster | undefined {
  const type = 'image/webp'
  if (view.getUint32(4, true) + 8 !== view.byteLength) return
  const chunk = view.getUint32(12)
  if (chunk === 0x56503858) { // VP8X, 24-bit canvas dimensions minus one
    const read = (offset: number) => view.getUint16(offset, true) + (view.getUint8(offset + 2) << 16)
    return { type, width: read(24) + 1, height: read(27) + 1 }
  }
  if (chunk === 0x5650384c && view.getUint8(20) === 0x2f) { // VP8L
    const size = view.getUint32(21, true)
    return { type, width: (size & 0x3fff) + 1, height: ((size >>> 14) & 0x3fff) + 1 }
  }
  if (chunk === 0x56503820 && (view.getUint32(22) & 0xffffff) === 0x9d012a) { // VP8
    return { type, width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
  }
}

/** Bound dimensions before asking the browser to allocate a decoded bitmap. */
export function rasterHeader(bytes: Uint8Array): Raster | undefined {
  if (bytes.length < 30) return
  const header = String.fromCharCode(...bytes.subarray(0, 16))
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (header === '\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR')
    return { type: 'image/png', width: view.getUint32(16), height: view.getUint32(20) }
  if (header.startsWith('\xff\xd8\xff')) return jpeg(view)
  if (header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP') return webp(view)
}

function completePng(bytes: Uint8Array, raw: string) {
  if (!raw.endsWith('\0\0\0\0IEND\xaeB\x60\x82')) return false
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let data = false
  let offset = 33 // signature and IHDR
  while (offset + 12 <= bytes.length - 12) {
    const length = view.getUint32(offset)
    const chunk = raw.slice(offset + 4, offset + 8)
    if (chunk === 'IDAT' && length) data = true
    if (['IHDR', 'IEND', 'acTL', 'eXIf', 'iTXt', 'zTXt', 'tEXt'].includes(chunk)) return false
    offset += 12 + length
  }
  return data && offset === bytes.length - 12
}

// Drafts can be restored without the original Blob. Only pass canonical,
// size-bounded data URLs to PptxGenJS, never imported previews or paths.
export function isPhotoDataUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 23 + 4 * Math.ceil(maxPhotoBytes / 3)) return false
  const prefix = /^data:(image\/(?:png|jpeg));base64,/.exec(value)
  if (!prefix) return false
  const payload = value.slice(prefix[0].length)
  let raw: string
  try { raw = atob(payload) }
  catch { return false }
  if (raw.length > maxPhotoBytes || btoa(raw) !== payload) return false
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  const image = rasterHeader(bytes)
  if (!image || image.type !== prefix[1] || !image.width || !image.height
    || Math.max(image.width, image.height) > maxPhotoEdge) return false
  if (image.type === 'image/jpeg') return raw.endsWith('\xff\xd9') && !raw.includes('Exif\0\0')
  return completePng(bytes, raw)
}
