import JSZip from 'jszip'

const MiB = 1024 * 1024
const damaged = 'PPTX 文件损坏或格式不受支持，请在 PowerPoint 中另存为 .pptx 后重试。'
const encrypted = '不支持加密文件或旧版 PPT，请先另存为未加密的 .pptx。'
type Entry = { size: number; crc: number; compression: 'STORE' | 'DEFLATE' }
const entries = new WeakMap<JSZip.JSZipObject, Entry>()

// JSZip normalizes paths and collapses duplicates during load. Validate the ZIP32
// directory first so an ambiguous package can never be silently rewritten.
function directory(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (at: number) => view.getUint16(at, true)
  const u32 = (at: number) => view.getUint32(at, true)
  if (bytes.length >= 4 && u32(0) === 0xe011cfd0) throw new Error(encrypted)
  let end = bytes.length - 22 // end of central directory, followed by an optional comment
  const first = Math.max(0, end - 65535)
  while (end >= first && u32(end) !== 0x06054b50) end--
  if (end < first || end + 22 + u16(end + 20) !== bytes.length) throw new Error(damaged)

  const count = u16(end + 10)
  const start = u32(end + 16)
  if (count > 4096) throw new Error('PPTX 部件超过 4096 个，请拆分后导入。')
  if (!count || u32(end + 4) || u16(end + 8) !== count || start + u32(end + 12) !== end)
    throw new Error(damaged)

  const utf8 = new TextDecoder('utf-8', { ignoreBOM: true })
  const spans: { start: number; end: number }[] = []
  const parts = new Map<string, Entry>()
  const names = new Set<string>()
  let pos = start
  let total = 0
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || u32(pos) !== 0x02014b50) throw new Error(damaged)
    const crc = u32(pos + 16)
    const packed = u32(pos + 20)
    const size = u32(pos + 24)
    const method = u16(pos + 10)
    const nameLength = u16(pos + 28)
    const local = u32(pos + 42)
    total += size
    if (total > 256 * MiB) throw new Error('PPTX 解压后超过 256 MiB，请压缩媒体或拆分后导入。')
    if (local + 30 > start || u32(local) !== 0x04034b50) throw new Error(damaged)
    if ((u16(pos + 8) | u16(local + 6)) & 1) throw new Error(encrypted)
    // Bit 3 means the CRC and lengths follow the payload instead of the header.
    if (!(u16(local + 6) & 8) && (u32(local + 14) !== crc || u32(local + 18) !== packed || u32(local + 22) !== size))
      throw new Error(damaged)
    const data = local + 30 + nameLength + u16(local + 28)
    if (method !== u16(local + 8) || (method !== 0 && method !== 8)
      || (method === 0 && size !== packed) || data + packed > start
      || !nameLength || nameLength > 1024 || nameLength !== u16(local + 26))
      throw new Error(damaged)

    const name = utf8.decode(bytes.subarray(pos + 46, pos + 46 + nameLength))
    if (name.includes('\ufffd') || name !== utf8.decode(bytes.subarray(local + 30, local + 30 + nameLength)))
      throw new Error(damaged)
    if (/^\/|\/\/|[\\:\x00-\x1f]|(^|\/)\.{1,2}(\/|$)/.test(name) || names.has(name.toLowerCase()))
      throw new Error('PPTX 部件路径无效或重复，请重新另存为 .pptx。')
    if (name.endsWith('/') && size) throw new Error(damaged)
    names.add(name.toLowerCase())
    spans.push({ start: local, end: data + packed })
    parts.set(name, { size, crc, compression: method ? 'DEFLATE' : 'STORE' })
    pos += 46 + nameLength + u16(pos + 30) + u16(pos + 32)
  }
  spans.sort((a, b) => a.start - b.start)
  if (pos !== end || spans.some((s, i) => i > 0 && s.start < spans[i - 1].end))
    throw new Error(damaged)
  return parts
}

export async function loadArchive(bytes: Uint8Array): Promise<JSZip> {
  if (bytes.byteLength > 64 * MiB) throw new Error('PPTX 文件超过 64 MiB，请压缩媒体或拆分后导入。')
  const parts = directory(bytes)
  const zip = await JSZip.loadAsync(bytes).catch(() => { throw new Error(damaged) })
  for (const [name, entry] of parts) {
    const file = zip.files[name]
    if (!file || (!file.dir && file.unsafeOriginalName !== name)) throw new Error(damaged)
    // JSZip reuses the original compressed payload when the method is unchanged.
    file.options.compression = entry.compression
    entries.set(file, entry)
  }
  return zip
}

// Check only parts actually read. Global checkCRC32 would inflate all embedded media.
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0)
  return n
})

// JSZip 3.10 exposes internalStream on ZipObject but omits it in its declarations.
interface StreamFile extends JSZip.JSZipObject {
  internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array>
}

export async function readPart(zip: JSZip, path: string): Promise<Uint8Array> {
  const file = zip.file(path)
  if (!file) throw new Error('PPTX 缺少部件 ' + path + '，请检查原文件。')
  const entry = entries.get(file)
  if (!entry) throw new Error(damaged)
  const limit = /\.(xml|rels)$/i.test(path) ? 8 : 20
  if (entry.size > limit * MiB) throw new Error('PPTX 部件 ' + path + ' 超过 ' + limit + ' MiB。')

  const output = new Uint8Array(entry.size)
  let offset = 0
  let crc = -1
  return new Promise((resolve, reject) => {
    const stream = (file as StreamFile).internalStream('uint8array')
    stream.on('data', chunk => {
      if (offset + chunk.length > output.length) {
        stream.pause()
        reject(new Error(damaged))
        return
      }
      output.set(chunk, offset)
      offset += chunk.length
      for (const b of chunk) crc = (crc >>> 8) ^ crcTable[(crc ^ b) & 255]
    }).on('error', () => reject(new Error(damaged))).on('end', () => {
      if (offset !== output.length || (~crc >>> 0) !== entry.crc) reject(new Error(damaged))
      else resolve(output)
    }).resume()
  })
}
