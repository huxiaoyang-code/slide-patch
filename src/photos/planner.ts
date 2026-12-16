import type { LayoutPort, PhotoGuide, PhotoSource, Plan, SlidePhoto, ThemeId } from '../contracts'

export type Placement = {
  id: string
  label: string
  page: string
  auto?: boolean
  description?: string
  photo: SlidePhoto
  source?: Omit<PhotoSource, 'page'>
}
export const maxPhotos = 12

export function firstAvailable(items: Placement[]) {
  const used = new Set(items.filter(item => !item.auto).map(item => Number(item.page)))
  let i = 1
  while (used.has(i)) i++
  return String(i)
}

export function placementIssue(items: Placement[], count: number) {
  const pages = new Set<number>()
  for (const [index, item] of items.entries()) {
    if (item.auto) {
      if (!item.description?.trim()) return '请为配图 ' + (index + 1) + ' 填写图片说明，或改用指定页码。'
      continue
    }
    const page = Number(item.page)
    if (!/^\d+$/.test(item.page) || !Number.isSafeInteger(page) || page < 1 || page > count)
      return '配图页码需在第 1 至 ' + count + ' 页之间。请修改页码或增加总页数。'
    if (pages.has(page)) return '第 ' + page + ' 页选了多张图片，每页可放一张。请调整页码。'
    pages.add(page)
  }
  if (pages.size >= count && items.some(i => i.auto)) return '每页已有指定配图，请留出至少一页供 AI 配图。'
  return ''
}

const photoId = (index: number) => 'img' + (index + 1)

// Stable within this submission. Do not copy labels (often filenames), source
// titles, URLs, asset UUIDs or image data from the local placement list.
export function photoGuide(items: Placement[]): PhotoGuide | undefined {
  const guide: PhotoGuide = { choices: [], fixedPages: [] }
  for (const [index, item] of items.entries()) {
    if (item.auto) guide.choices.push({ id: photoId(index), description: item.description?.trim() ?? '' })
    else guide.fixedPages.push(Number(item.page))
  }
  return guide.choices.length ? guide : undefined
}

// Attach only to the final ordered plan. Never pass bytes, names, search
// metadata, or URLs to the model, including in follow-up batches.
export function illustratedDeck(port: LayoutPort, plan: Plan, theme: ThemeId, items: Placement[]) {
  if (!items.length) return port.layout(plan, theme)
  const pages = plan.pages.slice()
  const credits: PhotoSource[] = []
  const missing: number[] = []
  const unused: number[] = []
  const fixed = new Set(items.filter(item => !item.auto).map(item => Number(item.page)))
  for (const [index, item] of items.entries()) {
    // Filtering or resuming may change the page number. Only manual pictures
    // target an absolute position. AI choices follow the surviving page.
    const page = item.auto
      ? pages.findIndex((p, i) => p.photoId === photoId(index) && !fixed.has(i + 1)) + 1
      : Number(item.page)
    if (!pages[page - 1]) {
      if (item.auto) unused.push(index + 1)
      else missing.push(page)
      continue
    }
    pages[page - 1] = { ...pages[page - 1], photo: item.photo }
    if (item.source) credits.push({ page, ...item.source })
  }
  const deck = port.layout({ ...plan, pages }, theme)
  if (credits.length) deck.photoSources = credits
  if (missing.length) deck.warnings.push('本次仅使用部分页面，未放入第 ' + missing.join('、') + ' 页的配图。')
  if (unused.length) deck.warnings.push('配图 ' + unused.join('、') + ' 未匹配到可用页面，已保留原有文字和指定配图。')
  return deck
}

export function imageRequest(brief: string): string | undefined {
  // A blank hint requests pictures without naming the search subject. A
  // separate local-only instruction applies to the whole submission.
  const offline = /(?:不[要用许能可准得]?|别|无需|禁止|严禁|请勿|避免)(?:从|到|在|去|使用|进行|自动)?(?:网上|网络|联网|上网|在线|外部)|\b(?:offline|local (?:photos?|images?) only)\b/i
  const local = /(?:用|采用|添加|插入|放|配)(?:我|已|自己|用户|附件中|的){0,3}(?:上传|提供|本地|自带|附带|附件).{0,8}(?:图片|照片|配图|素材|图像)|(?:手动|自己|自行)(?:选择图片|配图|选图)/
  if (offline.test(brief) || local.test(brief)) return
  const declined = /无[需须]|无配?图|不[要用需必想许加配放搜找带含能得准]|不(?:自动|希望|允许)|禁止|禁用|取消配图|勿|(?<!特)别|仅用文字|纯文[字本]|\b(?:no|without|don't|do not)\b/i
  const explicit = /(?:搜[索寻]?|查找|寻找|找)(.{0,32}?)(?:图片|照片|配图|插图|图像|图(?=$|[\s作做放用]))/
  const picker = /(?:配图|搜图|找图)(?!表|例|标|库|纸|案|层|谱|形)|(?:配|加|放|要|带)(?:上|些|几张|一张|一些|相关的?|合适的?)?图(?=$|\s)|图文(?:并茂|结合|混排)|\b(?:image search|(?:search for|add|include|with|use) (?:photos|images|pictures))\b/i
  const illustrate = /(?:配|加|放|插入|需要|附上|包含|提供|使用|要有|带|每一?页.{0,5}有).{0,30}(?:图片|照片|插图|图像|实景图|实拍图)(?!识别|分析|处理|压缩|检索|搜索|说明|链接|地址|编辑|算法|技术)|(?:图片|照片|插图|图像).{0,20}(?:都[要有]|必[须备]|不可少|不能少)|每一?页.{0,6}(?:一张图|一图|有图)/
  let hint: string | undefined
  for (const clause of brief.split(/[，。！？,;；.!?\r\n]/)) {
    if (declined.test(clause) && !/(?:不可少|不能少)/.test(clause)) {
      if (/(?:图片|配图(?!表)|插图|照片|搜图|找图|(?:要|用|有|无|带)图$|纯文[字本]|仅用文字|\b(?:images?|photos?|pictures?)\b)/i.test(clause)) hint = undefined
      continue
    }
    if (/(?:配图|搜图|图片|照片|图像)(?:的)?(?:功能|工具|规范|技术|原则|方法|技巧|策略|教程|搜索|检索|识别|处理|算法|隐私|来源分析|使用统计|费用)|如何.{0,12}(?:配图|搜图)/.test(clause)) continue
    const search = clause.match(explicit)
    const paired = /(?:图片|照片|插图)(?:跟|和|与|及|、|\+)(?:相关的?)?(?:历史|沿革|人文|起源)|(?:历史|沿革|人文|起源)(?:介绍|背景|故事)?(?:跟|和|与|及|、|\+)(?:相关的?)?(?:图片|照片|插图)/.test(clause)
    if (!search && !paired && !picker.test(clause) && !illustrate.test(clause)) continue
    if (search && /(?:柱状|饼|折线|流程|统计|架构|思维导|脑)图$/.test(search[0])) continue
    hint ??= ''
    if (!search) continue
    // Only a short, explicit subject between a search verb and an image noun.
    const subject = search[1].trim().replace(/^一下\s*/, '')
      .replace(/^(?:一些|点|[几两一二三四五六七八九十\d]+张)\s*/, '')
      .replace(/(?:相关)?的?$/, '').trim()
    if (/^[\p{L}\p{N} ·-]{2,24}$/u.test(subject) &&
        !/(?:相关|合适|适合|匹配|主题|资料|内容|每页|对应|好看|几张|^高清$|根据|代表性)/.test(subject)) hint = subject
  }
  return hint
}
