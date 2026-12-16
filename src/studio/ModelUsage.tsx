import { ChevronDown, ReceiptText } from 'lucide-react'
import { known, summarize, type ModelReport } from './models'
import m from './models.module.css'

function amount(n: number) {
  return Number(n.toPrecision(12)) + ' 额度'
}

export function ModelUsage({ report, label }: { report?: ModelReport; label: string }) {
  if (!report) return null
  const { calls, requested, names } = report
  const name = (id?: string) => id ? names.get(id) ?? id : '模型未返回'
  const { count, reported, total, models } = summarize(calls)
  const partial = calls.some(c => !c.model)
  const actual = !models.length ? '模型未返回' : (models.length === 1 ? name(models[0]) : models.length + ' 个模型') +
    (partial ? '（部分批次未知）' : '')
  const charge = !reported ? '用量未返回' : '已知 ' + amount(total) +
    (reported === count ? '' : '（' + reported + '/' + count + '）')
  const changed = requested && models.some(id => id !== requested)

  return <details className={m.usage}>
    <summary>
      <ReceiptText size={16} />
      <span><strong>{label}</strong>{changed && <em>实际模型有变化</em>}
        <span>实际使用 · {actual} · {charge}</span></span>
      <ChevronDown size={16} />
    </summary>
    <div>
      <div>提交时选择　{requested ? name(requested) : '自动选择'}</div>
      {count > 1 && <div>收到 {count} 次调用回执</div>}
      {calls.map(({ callId, model, first, last, quotaConsumed }, i) =>
        <div key={callId} className={m.call}>
          <span>{first && last ? '第 ' + first + (last === first ? '' : '–' + last) + ' 页' : '第 ' + (i + 1) + ' 次'}</span>
          <bdi title={model}>{name(model)}</bdi>
          <span>{known(quotaConsumed) ? amount(quotaConsumed) : '用量未返回'}</span>
        </div>)}
      <small>仅统计已收到的 AI 回执，不含配图。未返回用量的请求仍可能计费。</small>
    </div>
  </details>
}
