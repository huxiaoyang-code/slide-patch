import type { ModelReport } from '../contracts'
import { thinkingLabels } from './ModelPicker'
import m from './models.module.css'

function amount(cu?: number) {
  if (cu === undefined) return '用量未知'
  return cu > 0 && cu < 0.0001 ? '低于 0.0001 CU' : Number(cu.toFixed(4)) + ' CU'
}

function actualThinking(report: ModelReport) {
  if (report.thinking === undefined) return '思考状态未知'
  if (!report.thinking) return '思考关闭'
  const labels: Record<string, string> = { ...thinkingLabels, minimal: '极低', xhigh: '极高', max: '最高' }
  return '思考' + (report.effort ? '强度' + labels[report.effort] : '开启')
}

export function ModelReceipt({ reports, label }: { reports: ModelReport[]; label: string }) {
  const last = reports.at(-1)
  if (!last) return null
  const mismatch = reports.map(r => !!r.requestedModel && r.requestedModel !== r.model).lastIndexOf(true)
  const changed = reports[mismatch]
  const sum = reports.reduce((total, r) => total + (r.quotaConsumed ?? 0), 0)
  const known = reports.filter(r => r.quotaConsumed !== undefined).length
  const total = !known ? '用量未知' : known === reports.length ? amount(sum) : '已知 ' + amount(sum) + '，部分未知'
  return <div className={m.receipt} data-warning={!!changed}>
    <details>
      <summary>{label} · {reports.length > 1 ? reports.length + ' 次调用 · 最近使用' : '实际模型'} {last.model ?? '未知'} · {total}</summary>
      {reports.map((r, i) => <div className={m.line} key={i}>
        <b>{i + 1}. {r.model ?? '未返回模型名'} · {amount(r.quotaConsumed)}</b>
        <div>{r.requestedModel ? '首选 ' + r.requestedModel : '跟随 Anna'}
          {r.requestedThinking && ' · 设置 ' + thinkingLabels[r.requestedThinking]} · {actualThinking(r)}
          {r.applied === false && r.requestedThinking && r.requestedThinking !== 'default' && ' · 未应用思考设置'}</div>
        <div>Token 输入 {r.inputTokens ?? '未知'} · 输出 {r.outputTokens ?? '未知'}
          {r.reasoningTokens !== undefined && ' · 推理 ' + r.reasoningTokens}
          {r.effectiveTokens !== undefined && ' · 上限 ' + r.effectiveTokens}</div>
      </div>)}
    </details>
    {changed && <div role="status">{reports.length > 1 && '第 ' + (mismatch + 1) + ' 次调用'}首选 {changed.requestedModel}，{changed.model
      ? 'Anna 实际使用了 ' + changed.model : 'Anna 未返回实际模型名'}。</div>}
  </div>
}
