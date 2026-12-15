import { expect, test } from 'vitest'
import JSZip from 'jszip'
import { loadArchive, readPart } from '../../src/pptx/archive'

async function onePart(path = 'a.xml', text = '中文') {
  const zip = new JSZip().file(path, text, { createFolders: false })
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const end = bytes.length - 22
  const central = view.getUint32(end + 16, true)
  return { bytes, view, central, end }
}

test('handles offset views, inline data descriptors, UTF-8 names and mixed compression', async () => {
  const input = new JSZip()
    .file('ppt/a.xml', 'PPTX 演示', { compression: 'DEFLATE' })
    .file('ppt/媒体.png', new Uint8Array([0, 255, 10]), { compression: 'STORE' })
  const bytes = await input.generateAsync({ type: 'uint8array', streamFiles: true, comment: '备注' })
  const padded = new Uint8Array(bytes.length + 10)
  padded.set(bytes, 3)
  const zip = await loadArchive(padded.subarray(3, bytes.length + 3))
  expect(new TextDecoder().decode(await readPart(zip, 'ppt/a.xml'))).toBe('PPTX 演示')
  expect(zip.file('ppt/媒体.png')?.options.compression).toBe('STORE')
  const saved = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
  expect(await readPart(await loadArchive(saved), 'ppt/媒体.png')).toEqual(new Uint8Array([0, 255, 10]))
  await expect(readPart(zip, 'absent.xml')).rejects.toThrow('缺少部件')
})

test('explains unsupported legacy/encrypted files, truncated ZIPs and invalid paths', async () => {
  const { bytes, view, central } = await onePart()
  await expect(loadArchive(Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0))).rejects.toThrow('加密')
  await expect(loadArchive(bytes.subarray(0, bytes.length - 1))).rejects.toThrow('损坏')
  view.setUint16(central + 8, 1, true)
  await expect(loadArchive(bytes)).rejects.toThrow('加密')
  await expect(loadArchive((await onePart('../a.xml')).bytes)).rejects.toThrow('路径')
  const duplicate = new JSZip().file('a.xml', '1').file('A.xml', '2')
  await expect(loadArchive(await duplicate.generateAsync({ type: 'uint8array' }))).rejects.toThrow('重复')
})

test('enforces package limits before inflating entries', async () => {
  const { bytes, view, central, end } = await onePart()
  view.setUint32(central + 24, 257 * 1024 * 1024, true)
  await expect(loadArchive(bytes)).rejects.toThrow('256 MiB')
  view.setUint16(end + 10, 4097, true)
  await expect(loadArchive(bytes)).rejects.toThrow('4096')
})

test.each([['a.xml', 8], ['a.rels', 8], ['a.png', 20]] as const)(
  'applies an individual size limit when reading %s', async (path, limit) => {
    const { bytes, view, central } = await onePart(path)
    view.setUint32(central + 24, limit * 1024 * 1024 + 1, true)
    view.setUint32(22, limit * 1024 * 1024 + 1, true)
    await expect(readPart(await loadArchive(bytes), path)).rejects.toThrow(limit + ' MiB')
  },
)

test('rejects a damaged payload even if the ZIP directory can be loaded', async () => {
  const { bytes, view, central } = await onePart()
  view.setUint32(central + 16, 0, true)
  view.setUint32(14, 0, true)
  await expect(readPart(await loadArchive(bytes), 'a.xml')).rejects.toThrow('损坏')
})

test('stops streaming as soon as the advertised size is exceeded', async () => {
  const { bytes, view, central } = await onePart('a.xml', 'a'.repeat(65536))
  view.setUint32(central + 24, 30, true)
  view.setUint32(22, 30, true)
  await expect(readPart(await loadArchive(bytes), 'a.xml')).rejects.toThrow('损坏')
})
