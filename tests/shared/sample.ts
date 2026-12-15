/** Shared synthetic inputs. Factories return fresh data for every test. */
import type { EditState, Plan, Proposal, RewriteRequest, Selection, Slide } from '../../src/contracts'

export const phrase = '本周已完成系统升级的门店占比达到'
export const shorter = '门店升级进度为'
export const prefix = '统计结果：'
export const selected: Selection = {
  slideId: 's8', shapeId: 's8-body', range: { start: prefix.length, end: prefix.length + phrase.length },
}

export function sampleState(): EditState {
  const slide = (id: string): Slide => ({
    id, background: '#FFFFFF', shapes: [
      {
        id: id + '-body', name: '正文', x: 44, y: 150, w: 850, h: 90, kind: 'text',
        font: { fontSize: 22, color: '#121212', bold: false }, align: 'left',
        editable: ['text', 'color', 'bold', 'align', 'fontSize', 'x', 'y'],
        paragraphs: [{ runs: [
          { text: prefix }, { text: phrase },
          { text: '80%', style: { color: '#008850', bold: true } }, { text: '。' },
        ] }],
      },
      {
        id: id + '-bar', name: '色条', x: 44, y: 90, w: 80, h: 8, kind: 'rect',
        fill: '#008850', editable: ['fill', 'x', 'y'],
      },
    ],
  })
  return {
    deck: { title: '试点进度', width: 960, height: 540, slides: [slide('s8'), slide('s18')], warnings: [] },
    revision: 0, history: [],
    locks: [{ slideId: 's8', shapeId: 's8-body', kind: 'literal', value: '80%' }],
  }
}

export function sampleProposal(): Proposal {
  return {
    scope: { revision: 0, grants: [{ id: 'a', field: 'text', target: structuredClone(selected) }] },
    changes: [{ grantId: 'a', value: shorter }],
  }
}

export function sampleRewrite(): RewriteRequest {
  return { instruction: '精简表达，保留原意', targets: [{ grantId: 'a', text: phrase, protectedLiterals: ['80%'] }] }
}

export function samplePlan(): Plan {
  return {
    title: '门店系统升级',
    pages: [
      { kind: 'cover', title: '门店系统升级', subtitle: '试点复盘与下一步', items: [] },
      { kind: 'points', title: '先在试点门店验证', items: [
        { label: '收银', detail: '验证退款和跨店退换' }, { label: '库存', detail: '复核库存同步' },
      ] },
      { kind: 'comparison', title: '交接由人工核对改为系统校验', items: [
        { label: '原流程', detail: '店长核对纸质清单' }, { label: '新流程', detail: '店长只需复查差异项' },
      ] },
      { kind: 'metrics', title: '多数门店已完成升级', items: [
        { label: '门店升级进度', detail: '按本周试点清单统计', value: '80%' },
      ] },
      { kind: 'timeline', title: '下一批门店分两阶段上线', items: [
        { label: '准备', detail: '核验终端与网络' }, { label: '切换', detail: '闭店后执行并抽检' },
      ] },
      { kind: 'summary', title: '先解决差异再扩围', items: [
        { label: '本周行动', detail: '区域负责人逐店确认遗留问题' },
      ] },
    ],
  }
}
