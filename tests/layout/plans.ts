import type { PageItem, PagePlan, Plan } from '../../src/contracts'
import { samplePlan } from '../shared/sample'

export function sparsePlan(): Plan {
  const { pages, title } = samplePlan()
  return {
    title, pages: [
      { kind: 'cover', title, items: [] },
      { ...pages[1], items: pages[1].items.slice(0, 1) },
      { kind: 'metrics', title: '效果待复核', items: [{ label: '完成率', detail: '等待回收门店清单' }] },
      pages[4], pages[5],
    ],
  }
}

export function densePlan(): Plan {
  const items: PageItem[] = [
    { label: '门店收银与退款流程复核', detail: '区域负责人需要在闭店前逐一核对各终端的原始订单、退款及退换记录，发现不一致时请标明具体原因。' },
    { label: '设备与网络', detail: 'Connect each terminal to the store network and verify the local sync status before the change.' },
    { label: '核验记录与交接', detail: '核对批次 0012 对应的门店编号与系统版本。\n交接人分别签字确认，次日开店前回传。' },
    { label: '确认异常处理责任人', detail: '对尚未解决的差异项，记录负责同事与处理期限。保留原始记录以便后续抽检，避免重复核算。' },
  ]
  const subtitle = '按门店逐项核实，待所有差异关闭后再进入下一轮试点。'
  const title = '试点门店系统升级与库存同步复核工作进展及后续安排'
  const page = (kind: PagePlan['kind'], title: string, count: number): PagePlan =>
    ({ kind, title, subtitle, items: items.slice(0, count).map(item => ({ ...item })) })
  const timeline = page('timeline', '各阶段验收流程', 4)
  timeline.items.forEach((item, i) => { item.value = '2026-12-' + (15 + i) })
  timeline.items[0].label = '终端门店收银退款复核流程'
  const metrics = page('metrics', '本周试点数据', 3)
  metrics.items[0].value = '80.0%'
  metrics.items[1].value = '3.5 万家'
  metrics.items[2].value = '1,236,789.00'
  return {
    title, pages: [
      page('cover', title, 0),
      page('points', title, 4),
      page('comparison', '门店试点的两类检查项目', 2),
      metrics,
      timeline,
      page('points', 'Review the store rollout and reconciliation process', 3),
      { ...metrics, items: metrics.items.slice(0, 2) },
      page('timeline', '前三阶段复核', 3),
      page('points', '退款流程复核', 1),
      page('summary', '确认各项差异后再扩大试点范围', 3),
    ],
  }
}
