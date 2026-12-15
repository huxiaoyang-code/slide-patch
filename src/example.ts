import type { Plan, Project } from './contracts'
import { layout } from './layout'

// The material in this local example is fictional. No model call is made.
const plan: Plan = {
  title: '门店升级试点复盘',
  pages: [
    { kind: 'cover', title: '门店升级试点复盘', subtitle: '试点周报 · 示例数据', items: [] },
    { kind: 'points', title: '先在试点门店验证两个关键流程', items: [
      { label: '收银', detail: '逐笔核对退款记录，复查跨店退换订单。' },
      { label: '库存', detail: '闭店后核对系统账面库存与门店实物库存。' },
    ] },
    { kind: 'comparison', title: '店长从逐笔核对转向复查差异', items: [
      { label: '升级前', detail: '收银员打印清单，店长逐笔核对当日交易。' },
      { label: '升级后', detail: '系统先比对交易，店长只复查异常订单。' },
    ] },
    { kind: 'metrics', title: '大部分试点门店已完成升级', items: [
      { label: '门店升级进度', value: '80%', detail: '剩余门店将在复核退款流程后切换。' },
    ] },
    { kind: 'timeline', title: '按门店准备情况分批切换', items: [
      { label: '准备', detail: '区域负责人检查终端和网络。' },
      { label: '切换', detail: '值班人员在闭店后升级系统。' },
      { label: '复核', detail: '店长在次日开店前试跑一笔退款。' },
    ] },
    { kind: 'summary', title: '解决差异后再扩大试点', items: [
      { label: '下一步', detail: '本周由区域负责人逐店确认遗留问题，提交下一批切换名单。' },
    ] },
  ],
}

export function example(): Project {
  return { deck: layout(plan, 'light') }
}
