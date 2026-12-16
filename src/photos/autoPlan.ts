import type { Plan } from '../contracts'
import { maxPhotos, type Placement } from './planner'

// Queries are public keywords, never whole slide titles, source excerpts or
// filenames. Even an AI-supplied query must pass the same local filter.
function keyword(value?: string) {
  const q = value?.trim().replace(/\s+/g, ' ')
  if (!q || !/^[\p{L}\p{N} ·-]{2,38}$/u.test(q) || !/\p{L}/u.test(q) ||
    /\d{5}|(?:项目|编号|公司|客户|内部|机密|保密|合同|订单|预算|电话|个人|地址|邮箱|姓名|员工|账户|资料|附件|文件|原文|上传|文档|搜索|搜图|找图|配图|图片|照片|汇报|生成|演示|幻灯片|介绍|请|需要|要有|素材|根据|相关|合适|本文|每一?页|自动|图文)|\b(?:pptx?|private|internal|secret|confidential|token|password|email)\b/i.test(q)) return
  return q
}

function publicTopic(material: string, hint: string) {
  if (hint) return keyword(hint)
  const opening = material.split(/[，。！？,;；.!?\r\n]/, 1)[0].trim()
  if (opening.length > 70 || /[\/\\@：:]/.test(opening)) return
  const subject = opening
    .replace(/^(?:请|给我|帮我|想要|我想|制作|生成|写|做|一个|一份|[一二三四五六七八九十两\d]+页|关于|以|给|为|\s)+/, '')
    .replace(/(?:的?\s*(?:PPT|演示文稿|幻灯片|介绍|主题|导览|旅行|旅游|游览|指南|攻略)|[要需配加带].{0,12}(?:图|照片)).*$/i, '')
    .replace(/的$/, '').trim()
  return subject.length <= 24 ? keyword(subject) : undefined
}

function count(value: string) {
  const digit = (s: string) => '零一二三四五六七八九'.indexOf(s)
  if (/^\d+$/.test(value)) return Number(value)
  if (value === '两') return 2
  const [tens, units] = value.split('十')
  return units === undefined ? digit(tens) : (tens ? digit(tens) : 1) * 10 + digit(units)
}

function occupied(plan: Plan, photos: Placement[]) {
  const taken = new Set(photos.filter(p => !p.auto).map(p => Number(p.page)))
  photos.forEach((p, i) => {
    if (!p.auto) return
    const index = plan.pages.findIndex((page, n) => page.photoId === 'img' + (i + 1) && !taken.has(n + 1))
    if (index >= 0) taken.add(index + 1)
  })
  plan.pages.forEach((p, i) => { if (p.photo) taken.add(i + 1) })
  return taken
}

export function photoTasks(plan: Plan, photos: Placement[], material: string, hint: string, publicBriefOnly: boolean) {
  const taken = occupied(plan, photos)
  const subject = publicTopic(material, hint)
  const short = subject?.replace(/(?:的)?[春夏秋冬](?:天|季|日|游|景)的?/g, '')
    .replace(/(?:的)?(?:夜景|全景|风景|风光|之旅|漫游|漫步|打卡|赏[春夏秋冬]|[一二三四五六七八九十两\d]+日游)$/, '')
  const fallback = keyword(short) ?? subject
  const each = /(?:每一?页|所有页|各页|逐页)[^，。；,\n]{0,12}(?:图(?!表)|照片)|(?:图片|配图|照片).{0,8}每一?页|every slide/i.test(material)
  const pages = new Set<number>()
  if (!each) {
    if (/(?:封面|首页).{0,10}(?:图|照片)/.test(material)) pages.add(1)
    for (const m of material.matchAll(/第\s*([一二三四五六七八九十两\d]+)\s*页[^，。；,\n]{0,15}(?:图|照片)/g)) pages.add(count(m[1]))
  }
  const qty = material.match(/([一二三四五六七八九十两\d]+)\s*张[^，。；,\n]{0,12}?(?:图(?!表)|照片)/)
  const total = pages.size || (each ? plan.pages.length : qty ? count(qty[1]) : hint ? 1 : Math.min(3, plan.pages.length))
  const existing = [...taken].filter(i => pages.size ? pages.has(i) : !!plan.pages[i - 1]).length
  const wanted = Math.max(0, total - existing)
  const tasks = plan.pages.flatMap((p, i) => {
    const page = i + 1
    if (taken.has(page) || (pages.size && !pages.has(page))) return []
    const suggested = publicBriefOnly ? undefined : keyword(p.imageQuery)
    const query = suggested ?? subject
    const priority = (suggested ? 4 : 0) + (p.kind === 'cover' ? 6 : p.kind === 'summary' || p.kind === 'metrics' ? 0 : 1)
    return [{ page, query, fallback: fallback ?? query, priority }]
  })
  if (!each && !pages.size) tasks.sort((a, b) => b.priority - a.priority)
  return { wanted, tasks: tasks.slice(0, Math.max(0, Math.min(maxPhotos - photos.length, wanted))) }
}
