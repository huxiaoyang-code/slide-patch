import type { ModelReport } from '../contracts'
import { known, summarize } from './models'
import { thinkingLabels } from './ModelPicker'
import m from './models.module.css'

function amount(cu?: number) {
  if (!known(cu)) return '用量未知'
  return cu > 0 && cu < 0.0001 ? '低于 0.0001 CU' : Number(cu.toFixed(4)) + ' CU'
}

function actualThinking(report: ModelReport) {
  if (report.thinking === undefined) return '思考状态未知'
  if (!report.thinking) return '思考关闭'
  const labels: Record<string, string> = { ...thinkingLabels, minimal: '极低', xhigh: '极高', max: '最高' }
  return '思考' + (report.effort ? '强度' + labels[report.effort] : '开启')
}

export function ModelReceipt({ reports: receipts, label }: { reports: ModelReport[]; label: string }) {
  const { reports, reported, total: sum, models } = summarize(receipts)
  const last = reports.at(-1)
  if (!last) return null
  const different = reports.filter(r => r.requestedModel && r.model && r.requestedModel !== r.model)
  const changed = different.at(-1)
  const unknown = reports.filter(r => r.requestedModel && !r.model).length
  const total = !reported ? '用量未知' : reported === reports.length ? amount(sum)
    : '已知 ' + amount(sum) + '，部分未知（' + reported + '/' + reports.length + '）'
  const route = reports.length === 1 ? '实际模型' :
    reports.length + ' 次调用' + (models.length > 1 ? ' · ' + models.length + ' 个模型' : '') + ' · 最近使用'
  return <div className={m.receipt} data-warning={!!changed || unknown > 0}>
    <details>
      <summary>{label} · {route} {last.model ?? '未知'} · {total}</summary>
      {reports.map((r, i) => <div className={m.line} key={i}>
        <b>{r.first && r.last ? '第 ' + r.first + (r.first === r.last ? '' : '–' + r.last) + ' 页'
          : '第 ' + (i + 1) + ' 次'} · {r.model ?? '未返回模型名'} · {amount(r.quotaConsumed)}</b>
        <div>{r.requestedModel ? '首选 ' + r.requestedModel : '跟随 Anna'}
          {r.requestedThinking && ' · 设置 ' + thinkingLabels[r.requestedThinking]} · {actualThinking(r)}
          {r.applied === false && r.requestedThinking && r.requestedThinking !== 'default' && ' · 未应用思考设置'}</div>
        <div>Token 输入 {r.inputTokens ?? '未知'} · 输出 {r.outputTokens ?? '未知'}
          {r.reasoningTokens !== undefined && ' · 推理 ' + r.reasoningTokens}
          {r.effectiveTokens !== undefined && ' · 上限 ' + r.effectiveTokens}</div>
      </div>)}
      <small>仅统计已收到的 AI 回执，不含搜图。未返回用量的请求仍可能计费。</small>
    </details>
    {(changed || unknown > 0) && <div role="status">
      {changed && <>{different.length > 1 && different.length + ' 次调用与首选不同。'}
        {reports.length > 1 && '第 ' + (reports.lastIndexOf(changed) + 1) + ' 次调用'}
        首选 {changed.requestedModel}，Anna 实际使用了 {changed.model}。</>}
      {unknown > 0 && (reports.length === 1 ? 'Anna 未返回实际模型名。' : unknown + ' 次调用未返回实际模型名。')}
      首选设置未更改。
    </div>}
  </div>
}
