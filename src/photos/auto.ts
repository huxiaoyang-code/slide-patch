import type { Deck, ImageCandidate, LayoutPort, PhotoPort, Plan, ThemeId } from '../contracts'
import { photoTasks } from './autoPlan'
import { decodePhoto } from './decode'
import { illustratedDeck, imageRequest, type Placement } from './planner'
import { isPhotoDataUrl } from './raster'
import { photoSourceUrl } from './sourceUrl'
import { commonsFile } from './web'

type Action = 'search' | 'download'
export type AutoPhotoOptions = {
  layout: LayoutPort; plan: Plan; theme: ThemeId; photos: Placement[]; material: string
  port?: PhotoPort; signal: AbortSignal; publicBriefOnly?: boolean
  progress?(message: string): void
  onUsage?(info: { page: number; action: Action; cost?: number }): void
}

const words = new Intl.Segmenter('zh', { granularity: 'word' })
const commonsScope = ' site:commons.wikimedia.org'

function rank(item: ImageCandidate, query: string, relevant: Set<string>) {
  const { width: w, height: h } = item
  let score = commonsFile(item) ? 30 : 0
  if (item.license) score += 3
  if (w && h) {
    if (Math.max(w, h) > 16384 || w * h > 50000000 || Math.min(w, h) < 160) return -1
    if (Math.max(w, h) >= 800 && w * h <= 9000000) score += 4
    if (w / h > 0.65 && w / h < 2.4) score += 2
  }
  const title = item.title.toLowerCase()
  for (const word of query.toLowerCase().split(' ')) if (word.length >= 2 && title.includes(word)) score += 5
  for (const word of relevant) if (title.includes(word)) score += 4
  return score
}

function message(error: unknown) {
  return error instanceof Error && !/https?:|[\\/]|@/i.test(error.message)
    ? error.message.slice(0, 160) : '无法读取原图。'
}

// Host requests already in flight may still be billed. Abort the local wait
// immediately and never feed a late response into another search or download.
async function waitFor<T>(signal: AbortSignal, call: () => Promise<T>) {
  signal.throwIfAborted()
  let cancel: () => void
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
  })
  try { return await Promise.race([call(), aborted]) }
  finally { signal.removeEventListener('abort', cancel!) }
}

export async function autoIllustratedDeck(options: AutoPhotoOptions): Promise<Deck> {
  const { layout, plan, theme, photos, material, port, signal, progress, onUsage } = options
  signal.throwIfAborted()
  const hint = imageRequest(material)
  if (hint === undefined) return illustratedDeck(layout, plan, theme, photos)
  const { tasks, wanted } = photoTasks(plan, photos, material, hint, !!options.publicBriefOnly)
  const warnings: string[] = []
  const placed = [...photos]
  const sources = new Set(photos.map(p => photoSourceUrl(p.source?.url)))
  const data = new Set([...photos.map(p => p.photo.dataUrl), ...plan.pages.map(p => p.photo?.dataUrl)])
  const attempted = new Set<string>()
  const cache = new Map<string, ImageCandidate[]>()
  const commonsOnly = /(?:只|仅|限).{0,8}(?:维基|wikimedia|commons)|commons only/i.test(material)
  let fallbackKey: string | undefined
  let stopped = false

  async function search(page: number, query: string) {
    const cached = cache.get(query)
    if (cached) return cached
    progress?.('第 ' + page + ' 页 · 正在搜索配图')
    const { items, cost } = await waitFor(signal, () => port!.search(query))
    signal.throwIfAborted()
    onUsage?.({ page, action: 'search', cost })
    cache.set(query, items)
    return items
  }

  async function pick(page: number, topic: string, scoped: boolean) {
    const items = await search(page, topic + (scoped ? commonsScope : ''))
    // Locally prefer the landmark/object being discussed on this page. Do
    // not send page copy to search, even for a cached deck-wide query.
    const p = plan.pages[page - 1]
    const context = [p.title, ...p.items.map(item => item.label)].join(' ').slice(0, 200).toLowerCase()
    const relevant = new Set(Array.from(words.segment(context)).filter(s => s.isWordLike && s.segment.length > 1)
      .map(s => s.segment))
    const candidates = items.map(item => ({ item, score: rank(item, topic, relevant) }))
      .filter(({ item, score }) => score >= 0 && (!scoped || commonsFile(item)))
      .sort((a, b) => b.score - a.score)
    let attempts = 0
    let reason = '未找到可用且不重复的图片。'
    for (const { item } of candidates) {
      const url = photoSourceUrl(item.url)
      const key = item.image.split(/[?#]/, 1)[0]
      if (!url || sources.has(url) || attempted.has(key) || !/^https?:\/\//i.test(item.image)) continue
      if (++attempts > 3) break
      const direct = !!commonsFile(item)
      attempted.add(key)
      progress?.('第 ' + page + ' 页 · 正在读取配图原图')
      try {
        const { file, cost, license } = await waitFor(signal, () => port!.download(item))
        signal.throwIfAborted()
        onUsage?.({ page, action: 'download', cost: cost ?? (direct ? 0 : undefined) })
        const photo = await waitFor(signal, () => decodePhoto(file))
        signal.throwIfAborted()
        if (!isPhotoDataUrl(photo.dataUrl) || data.has(photo.dataUrl)) {
          reason = '原图无效或与已有配图重复。'
          if (!direct) break
          continue
        }
        data.add(photo.dataUrl)
        sources.add(url)
        placed.push({ id: 'auto-' + page, label: item.title, photo, page: String(page),
          source: { title: item.title, url, license: license ?? item.license } })
        return
      } catch (error) {
        signal.throwIfAborted()
        reason = message(error)
        if (!direct || /权限|额度|超时|permission|quota|429/i.test(reason)) throw error
      }
    }
    return reason
  }

  if (wanted > 0 && !port) warnings.push('当前无法使用 Anna 配图服务，请手动添加图片。')
  else if (port) for (const { page, query, fallback } of tasks) {
    signal.throwIfAborted()
    if (!query) {
      warnings.push('第 ' + page + ' 页缺少明确的公开配图关键词，请手动选图。')
      continue
    }
    try {
      let reason = await pick(page, query, true)
      // One short alternate search for the whole deck, never a paid retry
      // after a permission, transport or quota failure.
      const scoped = fallback !== query
      const key = fallback + (scoped ? commonsScope : '')
      if (reason && fallback && (!commonsOnly || scoped) && (!fallbackKey || fallbackKey === key || cache.has(key))) {
        if (!cache.has(key)) fallbackKey = key
        reason = await pick(page, fallback, scoped)
      }
      if (reason) warnings.push('第 ' + page + ' 页未完成配图。' + reason)
    } catch (error) {
      signal.throwIfAborted()
      warnings.push('第 ' + page + ' 页配图失败，已停止后续联网配图。' + message(error))
      stopped = true
      break
    }
  }
  signal.throwIfAborted()
  const deck = illustratedDeck(layout, plan, theme, placed)
  const added = placed.slice(photos.length).filter(p => deck.slides[Number(p.page) - 1]?.shapes.some(s =>
    s.kind === 'readonly' && s.previewKind === 'generated-photo' && s.previewDataUrl === p.photo.dataUrl)).length
  if (added < placed.length - photos.length) {
    warnings.push('部分配图未嵌入文稿，请检查页面或手动添加。')
    deck.photoSources = deck.photoSources?.filter(s => deck.slides[s.page - 1]?.shapes.some(shape =>
      shape.kind === 'readonly' && shape.previewKind === 'generated-photo'))
  }
  if (added < wanted && !stopped && port && wanted > tasks.length)
    warnings.push('配图数量超出可用页数或 12 张上限。')
  if (added < wanted) warnings.unshift('自动配图实际新增 ' + added + ' 张，计划补充 ' + wanted + ' 张。')
  deck.warnings.push(...warnings)
  return deck
}
