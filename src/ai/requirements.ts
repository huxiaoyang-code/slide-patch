import type { PagePlan, Plan } from '../contracts'

const historyTopic = /历史(?!数据|记录|版本|同期|成绩|报表|订单|价格|销量|行情|对比|指标|走势|业绩|交易|分位|最高|最低)|沿革|来历|由来|起源|发展史|变迁史|建造史|史实|人文典故|\bhistory\b(?! (?:data|log|record))|\bhistorical (?:background|context|events|overview)\b/i

export function requestsHistory(brief: string) {
  let wanted = false
  for (const part of brief.split(/[，。；！？,;.!?\n]|但是|改为|而是/)) {
    const hit = historyTopic.exec(part)
    if (!hit) continue
    const before = part.slice(0, hit.index)
    const after = part.slice(hit.index + hit[0].length)
    wanted = !/(?:不要|无需|别|不必|不需要|不用|去掉|省略|不讲|不写|不含|排除|避免|禁止|不涉及|不包含|\b(?:without|no|omit|skip|exclude|do not)\b).{0,14}$/i.test(before)
      && !/^(?:介绍|内容|背景)?(?:不用|不要|省略|不必|略过|无需)/.test(after)
  }
  return wanted
}

// Check that prose actually describes a past event. A topic label, an
// instruction, or boilerplate about a "long history" is insufficient.
// This checks coverage only, not the truth of the account.
const past = /公元|世纪|年代|时期|年间|朝代|王朝|古代|近代|古时|年号|当年|当时|昔日|初年|末年|前身|最早|最初|曾经|始于|始建|起源于|[〇零一二三四五六七八九\d]{3,4}年|春秋战国|战国|三国|南北朝|五代|北宋|南宋|东汉|西汉|盛唐|晚唐|民国|明清|隋唐|唐宋|[秦汉隋唐宋元明清](?:初|朝|代|末|时)|\b(?:ancient|medieval|century|dynasty|\d{3,4}s?)\b/i
const event = /创办|创立|创建|发明|研发|创作|修建|开凿|修筑|疏[浚通]|筑|开通|修复|改建|重建|建造|兴建|建成|建于|建都|始建|建[立设]|设立|创设|整治|治理|开辟|开创|启用|兴起|兴盛|盛行|流传|传入|诞生|源于|起源|始于|崛起|奠定|形成|得名|命名|改[名称]|迁[移至都]|开[放始]|发展为|演变|成为|被列入|列为|纳入|留下|写下|题[诗字名]|驻守|出任|主持|设为|成立|发布|推出|发现|问世|爆发|发生|确立|发起|颁布|改革|统治|建立|征服|灭亡|结束|更迭|\b(?:founded|built|created|established|launched|began|opened|developed|became|introduced|invented|renamed|restored|rebuilt|originated)\b/i

export function historyOn(page: PagePlan) {
  if (page.kind === 'cover') return false
  const body = [page.subtitle, ...page.items.map(i => i.label + ' ' + i.detail)].filter(Boolean).join(' ')
  return body.length >= 10 && event.test(body) && past.test(page.title + ' ' + body)
}

export function needsHistory(plan: Plan, brief: string) {
  return requestsHistory(brief) && !plan.pages.some(historyOn)
}

export function historyTarget(plan: Plan) {
  const explicit = plan.pages.findIndex(p => p.kind !== 'cover' && historyTopic.test(p.title))
  return explicit >= 0 ? explicit : plan.pages.findIndex(p => p.kind !== 'cover')
}
