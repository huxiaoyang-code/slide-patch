import type { ImageCandidate, PhotoPort } from '../contracts'
import { photoSourceUrl } from './sourceUrl'

type Hit = {
  image_url?: string; thumbnail_url?: string; source_url?: string; title?: string
  license_hint?: string; width?: number; height?: number; mime_type?: string
}

export type HostWeb = {
  imageSearch(input: { query: string; max_results: number }): Promise<{ results: Hit[]; quota_consumed?: number }>
  imageFetch(input: { url: string; max_bytes: number }): Promise<{
    get_url: string; bytes_size: number; mime_type: string; quota_consumed?: number
  }>
}

const storage = 'https://5244841125c1e42784f5bda924751be6.r2.cloudflarestorage.com'
const maxBytes = 8 * 1024 * 1024
const clean = (text?: unknown) => typeof text === 'string'
  ? text.replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, ' ').trim().slice(0, 140) : ''
const cost = (value?: number) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined

function publicImage(value?: string) {
  if (!value || typeof value !== 'string' || value.length > 4096) return
  try {
    const url = new URL(value)
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return
    return url
  } catch { return }
}

// Only thumbnails from known CDNs are shown before an explicit selection.
export function candidates(hits: Hit[]) {
  const seen = new Set<string>()
  const items: ImageCandidate[] = []
  for (const hit of hits.slice(0, 24)) {
    const image = publicImage(hit?.image_url)
    const url = photoSourceUrl(hit?.source_url ?? '')
    if (!image || !url || seen.has(image.href) || /\.(gif|svg|avif)$/i.test(image.pathname)) continue
    const preview = publicImage(hit.thumbnail_url)
    const thumbnail = preview && /^https:\/\/(?:encrypted-tbn[0-3]\.gstatic\.com|tse[1-4]\.mm\.bing\.net)$/.test(preview.origin)
      ? preview.href : undefined
    seen.add(image.href)
    items.push({
      image: image.href, thumbnail, url, title: clean(hit.title) || new URL(url).hostname,
      width: Number.isSafeInteger(hit.width) ? hit.width : undefined,
      height: Number.isSafeInteger(hit.height) ? hit.height : undefined,
      license: clean(hit.license_hint) || undefined,
    })
  }
  return items
}

function userError(e: unknown, action: string) {
  const error = e as { code?: string; data?: { errorCode?: string } }
  const code = String(error?.data?.errorCode ?? error?.code ?? '')
  if (/QUOTA|429/i.test(code)) return Error('Anna 额度不足，请改用本地图片。')
  if (/NOT_GRANTED|permission|disabled/i.test(code)) return Error('当前没有 Anna 图片服务权限，请检查应用授权或添加本地图片。')
  if (/TIMEOUT/i.test(code)) return Error(action + '超时，请确认用量后再试。')
  return Error(action + '失败，请换个关键词或使用本地图片。未自动重试。')
}

// A user can fetch a Wikimedia Commons image directly. Other hosts must
// go through Anna. No redirects, cookies, referrer, or signed image URLs.
export function commonsFile(item: ImageCandidate) {
  const url = publicImage(item.url)
  if (url?.origin !== 'https://commons.wikimedia.org') return
  try {
    const file = decodeURIComponent(url.pathname.slice('/wiki/'.length))
    if (url.pathname.startsWith('/wiki/') && /^File:[^<>|{}\[\]\x00-\x1f/]+\.(jpg|jpeg|png|webp)$/i.test(file)) return file
  } catch { return }
}

function publicCommonsImage(value: string) {
  const url = publicImage(value)
  if (url?.origin === 'https://upload.wikimedia.org' && url.pathname.startsWith('/wikipedia/commons/'))
    return url.origin + url.pathname
}

const options = () => ({
  credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout(20000),
} as const)

async function readCommons(title: string, item: ImageCandidate) {
  const query = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', origin: '*', prop: 'imageinfo',
    iiprop: 'url|extmetadata', iiextmetadatafilter: 'LicenseShortName|Artist|LicenseUrl',
    titles: title,
  })
  let image = publicCommonsImage(item.image)
  let license = item.license
  try {
    const response = await fetch('https://commons.wikimedia.org/w/api.php?' + query, options())
    const data = await response.json()
    const info = data.query.pages[0].imageinfo[0]
    const metadata = info.extmetadata
    // Metadata can contain markup. Keep only plain text for the notes.
    const author = clean(String(metadata?.Artist?.value ?? '').replace(/<[^>]*>/g, ''))
    const legal = clean(metadata?.LicenseShortName?.value)
    const link = photoSourceUrl(metadata?.LicenseUrl?.value)
    if (legal) license = [author, legal, link, '已缩放并重新编码'].filter(Boolean).join(' · ')
    image ??= publicCommonsImage(info.url)
  } catch { /* A verified Commons CDN URL still works without the optional credit hint. */ }
  if (!image) throw Error()
  return { file: await readImage(image), license }
}

async function readImage(url: string, expected?: number) {
  const response = await fetch(url, options())
  const type = response.headers.get('content-type')?.split(';')[0] ?? ''
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes ||
      (expected === undefined && !/^image\/(jpeg|png|webp)$/i.test(type))) {
    await response.body?.cancel()
    throw Error()
  }
  const reader = response.body.getReader()
  const parts: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  for (;;) {
    const part = await reader.read()
    if (part.done) break
    size += part.value.byteLength
    if (size > (expected ?? maxBytes)) {
      await reader.cancel()
      throw Error()
    }
    parts.push(part.value)
  }
  if (!size || (expected !== undefined && expected !== size)) throw Error()
  return new Blob(parts, { type })
}

export function createPhotos(web: HostWeb): PhotoPort {
  return {
    async search(query) {
      if (!query.trim() || query.trim().length > 120) throw Error('请输入 1–120 字搜图关键词。')
      try {
        const result = await web.imageSearch({ query: query.trim(), max_results: 8 })
        return { items: candidates(result.results), cost: cost(result.quota_consumed) }
      } catch (e) { throw userError(e, '搜索图片') }
    },
    async download(item) {
      if (!publicImage(item.image)) throw Error('图片地址不可用，请换一张。')
      const commons = commonsFile(item)
      if (commons) {
        try { return await readCommons(commons, item) }
        catch { throw Error('无法直接读取此图。请换一张，或打开出处保存后在本机添加。未调用 Anna 取图。') }
      }
      let result
      try { result = await web.imageFetch({ url: item.image, max_bytes: maxBytes }) }
      catch (e) { throw userError(e, '获取原图') }
      const charged = cost(result.quota_consumed)
      const billed = charged === undefined ? '本次可能已计费。' : '本次消耗 ' + charged + ' 额度。'
      try {
        const file = new URL(result.get_url, location.origin)
        const dev = (location.hostname === 'localhost' || location.hostname === '127.0.0.1') && file.origin === location.origin &&
          /^\/_dev\/web-images\/[a-f0-9]+\.(jpg|jpeg|png|webp)$/i.test(file.pathname)
        if (file.username || file.password || (!dev && file.origin !== storage) ||
            !Number.isSafeInteger(result.bytes_size) || result.bytes_size <= 0 || result.bytes_size > maxBytes ||
            !/^image\/(jpeg|png|webp)$/i.test(result.mime_type)) throw Error()
        return { file: await readImage(file.href, result.bytes_size), cost: charged }
      } catch {
        throw Error('Anna 已取图，但浏览器无法读取这张图片。' + billed + '可从来源页保存图片后在本机添加。')
      }
    },
  }
}
