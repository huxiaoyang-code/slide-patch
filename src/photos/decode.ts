import type { SlidePhoto } from '../contracts'
import { maxPhotoBytes, maxPhotoEdge, rasterHeader } from './raster'

const invalid = '无法读取这张图片，请选择有效的 JPEG、PNG 或 WebP 文件。'
const failed = '图片处理失败，请缩小图片后重试。'

function encode(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob?.size ? resolve(blob) : reject(Error(failed)), type, quality)
  })
}

function dataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(Error(failed))
    reader.readAsDataURL(blob)
  })
}

function transparent(context: CanvasRenderingContext2D, width: number, height: number) {
  const { data } = context.getImageData(0, 0, width, height)
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true
  return false
}

/** Local pixels only. Drawing the oriented bitmap strips the source file's
 * EXIF, name, comments and other metadata before it enters a draft. */
export async function decodePhoto(file: Blob): Promise<SlidePhoto> {
  if (!file.size) throw Error('图片文件为空。')
  if (file.size > 12 * 1024 * 1024) throw Error('单张图片不能超过 12 MiB。')
  const header = rasterHeader(new Uint8Array(await file.arrayBuffer()))
  if (!header || !header.width || !header.height) throw Error(invalid)
  if (Math.max(header.width, header.height) > 16_384 || header.width * header.height > 50_000_000)
    throw Error('图片尺寸过大，请将长边缩至 16384 像素以内，总像素控制在 5000 万以内。')

  const source = file.slice(0, file.size, header.type)
  if (typeof createImageBitmap !== 'function') throw Error('当前浏览器无法处理配图，请更新浏览器后重试。')
  const bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' })
    .catch(() => { throw Error(invalid) })
  try {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) throw Error(failed)
    let scale = Math.min(1, maxPhotoEdge / Math.max(bitmap.width, bitmap.height))
    let type = header.type === 'image/jpeg' ? 'image/jpeg' : 'image/png'
    let quality = 0.88
    for (let attempt = 0; attempt < 6; attempt++) {
      const width = canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      const height = canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      context.imageSmoothingQuality = 'high'
      context.drawImage(bitmap, 0, 0, width, height)
      const blob = await encode(canvas, type, quality)
      if (blob.size <= maxPhotoBytes) return { dataUrl: await dataUrl(blob), width, height }
      // Keep transparency intact. For opaque photos try JPEG before cutting resolution.
      if (!attempt && type === 'image/png' && !transparent(context, width, height)) type = 'image/jpeg'
      else if (type === 'image/jpeg' && quality > 0.72) quality = 0.72
      else scale *= Math.min(0.85, Math.sqrt(maxPhotoBytes / blob.size) * 0.95)
    }
    throw Error(failed)
  } finally {
    bitmap.close()
  }
}
