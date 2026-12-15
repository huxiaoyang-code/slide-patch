import type { LayoutPort, PhotoSource, Plan, SlidePhoto, ThemeId } from '../contracts'

export type Placement = {
  id: string
  label: string
  page: string
  photo: SlidePhoto
  source?: Omit<PhotoSource, 'page'>
}
export const maxPhotos = 12

export function firstAvailable(items: Placement[]) {
  const used = new Set(items.map(item => Number(item.page)))
  let i = 1
  while (used.has(i)) i++
  return String(i)
}

export function placementIssue(items: Placement[], count: number) {
  const pages = new Set<number>()
  for (const item of items) {
    const page = Number(item.page)
    if (!/^\d+$/.test(item.page) || !Number.isSafeInteger(page) || page < 1 || page > count)
      return '配图页码需在第 1 至 ' + count + ' 页之间。请修改页码或增加总页数。'
    if (pages.has(page)) return '第 ' + page + ' 页选了多张图片，每页可放一张。请调整页码。'
    pages.add(page)
  }
  return ''
}

// Attach only to the final ordered plan. Never pass bytes, names, search
// metadata, or URLs to the model, including in follow-up batches.
export function illustratedDeck(port: LayoutPort, plan: Plan, theme: ThemeId, items: Placement[]) {
  if (!items.length) return port.layout(plan, theme)
  const pages = plan.pages.slice()
  const credits: PhotoSource[] = []
  const missing: number[] = []
  for (const item of items) {
    const page = Number(item.page)
    if (!pages[page - 1]) { missing.push(page); continue }
    pages[page - 1] = { ...pages[page - 1], photo: item.photo }
    if (item.source) credits.push({ page, ...item.source })
  }
  const deck = port.layout({ ...plan, pages }, theme)
  if (credits.length) deck.photoSources = credits
  if (missing.length) deck.warnings.push('本次仅使用部分页面，未放入第 ' + missing.join('、') + ' 页的配图。')
  return deck
}

export function imageRequest(brief: string): string | undefined {
  // A blank hint opens the picker without copying the surrounding brief into search.
  const declined = /无[需须]|无配图|不[要用需必想许加配放搜找带含能得]|不(?:自动|希望|允许)|禁止|禁用|取消配图|勿|(?<!特)别|仅用文字|纯文字|\b(?:no|without|don't|do not)\b/i
  const explicit = /(?:搜[索寻]?|查找|寻找|找)(.{0,32}?)(?:图片|照片|配图|插图|图像|图(?=$|[\s作做放用]))/
  const picker = /(?:配图|搜图|找图)(?!表)|(?:配|加|放)(?:上|些|几张|一张|一些)?图(?=$|\s)|image search|search for (?:photos|images)/i
  const illustrate = /(?:配|加|放|插入|需要|附上|提供|使用|要有|带上|每一?页.{0,5}有).{0,30}(?:图片|照片|插图|图像)/
  let hint: string | undefined
  for (const clause of brief.split(/[，。！？,;；.!?\r\n]/)) {
    if (declined.test(clause)) continue
    const search = clause.match(explicit)
    if (!search && !picker.test(clause) && !illustrate.test(clause)) continue
    if (search && /(?:柱状|饼|折线|流程|统计|架构|思维导|脑)图$/.test(search[0])) continue
    hint = ''
    if (!search) continue
    // Only a short, explicit subject between a search verb and an image noun.
    const subject = search[1].trim().replace(/^一下\s*/, '')
      .replace(/^(?:一些|点|[几两一二三四五六七八九十\d]+张)\s*/, '')
      .replace(/(?:相关)?的?$/, '').trim()
    if (/^[\p{L}\p{N} ·-]{2,24}$/u.test(subject) &&
        !/(?:相关|合适|适合|匹配|主题|资料|内容|每页|对应|好看|几张|^高清$|根据|代表性)/.test(subject)) return subject
  }
  return hint
}
