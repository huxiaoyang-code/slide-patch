import { afterEach, expect, test, vi } from 'vitest'
import { decodePhoto } from '../../src/photos/decode'
import { rasterHeader } from '../../src/photos/raster'
import { photoSourceUrl } from '../../src/photos/sourceUrl'
import { jpeg, png } from './fixtures'

const bytes = (url: string) => Buffer.from(url.split(',')[1], 'base64')
const input = (url: string) => new Blob([bytes(url)])
afterEach(() => vi.unstubAllGlobals())

test('read dimensions from the image header, including three common WebP encodings', () => {
  expect(rasterHeader(bytes(jpeg))).toEqual({ type: 'image/jpeg', width: 3, height: 2 })
  expect(rasterHeader(bytes(png))).toEqual({ type: 'image/png', width: 1, height: 1 })
  const webp = Buffer.alloc(30)
  webp.write('RIFF')
  webp.writeUInt32LE(webp.length - 8, 4)
  webp.write('WEBPVP8 ', 8)
  webp.writeUInt32LE(10, 16)
  webp.write('9d012a', 23, 'hex')
  webp.writeUInt16LE(800, 26)
  webp.writeUInt16LE(600, 28)
  const size = { type: 'image/webp', width: 800, height: 600 }
  expect(rasterHeader(webp)).toEqual(size)
  webp.write('VP8L', 12)
  webp[20] = 0x2f
  webp.writeUInt32LE(799 | 599 << 14, 21)
  expect(rasterHeader(webp)).toEqual(size)
  webp.write('VP8X', 12)
  webp.writeUIntLE(799, 24, 3)
  webp.writeUIntLE(599, 27, 3)
  expect(rasterHeader(webp)).toEqual(size)
})

test('reject oversized, forged and unsupported input before allocating a bitmap', async () => {
  const decode = vi.fn()
  vi.stubGlobal('createImageBitmap', decode)
  await expect(decodePhoto(new Blob())).rejects.toThrow('为空')
  await expect(decodePhoto(new Blob([new Uint8Array(12 * 1024 * 1024 + 1)]))).rejects.toThrow('12 MiB')
  for (const raw of ['<svg/>', 'GIF89a', 'https://example.org/image.jpg', 'data:image/png;base64,abc']) {
    await expect(decodePhoto(new Blob([raw], { type: 'image/png' }))).rejects.toThrow('JPEG')
  }
  const broken = bytes(jpeg)
  broken.writeUInt16BE(65535, 4)
  await expect(decodePhoto(new Blob([broken]))).rejects.toThrow('JPEG')
  for (const [w, h] of [[0, 10], [16_385, 3], [8000, 8000]]) {
    const raw = bytes(png)
    raw.writeUInt32BE(w, 16)
    raw.writeUInt32BE(h, 20)
    await expect(decodePhoto(new Blob([raw]))).rejects.toThrow(w ? '尺寸' : 'JPEG')
  }
  expect(decode).not.toHaveBeenCalled()
})

// Simulate only browser APIs. Output bytes stand in for a real canvas encoder.
function browser(width: number, height: number, output: (type: string, quality: number) => Blob | null) {
  const bitmap = { width, height, close: vi.fn() }
  const decode = vi.fn(async () => bitmap)
  const context = { drawImage: vi.fn(), getImageData: () => ({ data: [1, 2, 3, 0] }) }
  const canvas = {
    getContext: () => context,
    toBlob: (done: BlobCallback, type: string, quality: number) => done(output(type, quality)),
  }
  vi.stubGlobal('createImageBitmap', decode)
  vi.stubGlobal('document', { createElement: () => canvas })
  vi.stubGlobal('FileReader', class {
    result = ''
    onload = () => {}
    async readAsDataURL(blob: Blob) {
      this.result = 'data:' + blob.type + ';base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64')
      this.onload()
    }
  })
  return { bitmap, context, decode }
}

test('respect browser orientation, bound edge and bytes, re-encode locally and release the bitmap', async () => {
  const encode = vi.fn((type: string, quality: number) => new Blob([
    quality > 0.8 ? new Uint8Array(1_048_577) : bytes(jpeg),
  ], { type }))
  const { decode, context, bitmap } = browser(2000, 3000, encode)
  const raw = bytes(jpeg)
  const frame = raw.indexOf(Buffer.from([255, 192]))
  raw.writeUInt16BE(2000, frame + 5)
  raw.writeUInt16BE(3000, frame + 7)
  const file = new File([raw], 'private.jpg')
  const photo = await decodePhoto(file)
  expect(decode).toHaveBeenCalledWith(expect.objectContaining({ type: 'image/jpeg' }), { imageOrientation: 'from-image' })
  expect(context.drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 1067, 1600)
  expect(encode).toHaveBeenCalledTimes(2)
  expect(photo).toEqual({ width: 1067, height: 1600, dataUrl: jpeg })
  expect(bitmap.close).toHaveBeenCalledOnce()
})

test('keep transparency when shrinking oversized PNG and release resources on encoder failure', async () => {
  let first = true
  const { bitmap } = browser(1600, 800, type => {
    const data = first ? new Uint8Array(2 * 1024 * 1024) : bytes(png)
    first = false
    return new Blob([data], { type })
  })
  const photo = await decodePhoto(input(png))
  expect(photo.dataUrl).toBe(png)
  expect(photo.width).toBeLessThan(1600)
  expect(bitmap.close).toHaveBeenCalledOnce()
  const failed = browser(1, 1, () => null)
  await expect(decodePhoto(input(png))).rejects.toThrow('处理失败')
  expect(failed.bitmap.close).toHaveBeenCalledOnce()
})

test('only retain public HTTP(S) attribution links without credentials or temporary signatures', () => {
  expect(photoSourceUrl('https://example.org/photo?id=5#section')).toBe('https://example.org/photo?id=5')
  expect(photoSourceUrl('http://example.org')).toBe('http://example.org/')
  for (const value of [null, 'data:image/jpeg;base64,abc', 'file:///private', '//example.org', 'https://',
    'https://x:pass@example.org', 'https://site/?sig=abc', 'https://site/?access_token=abc',
    'https://site/?X-Amz-Signature=abc', 'https://site/?%73ignature=abc']) expect(photoSourceUrl(value)).toBeUndefined()
})
