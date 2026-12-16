import type { ModelInfo, ModelReport } from '../contracts'

export function known(value?: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

// The AI port only publishes comparable CU per million tokens. Do not rank
// two offers with different multipliers or assume an input/output ratio.
export function priceHint(model: ModelInfo, list: ModelInfo[]) {
  if (!known(model.inputCU) || !known(model.outputCU)) return '价格未知'
  let cheaper = false
  let dearer = false
  for (const other of list) {
    if (other.modelName === model.modelName || !known(other.inputCU) || !known(other.outputCU) ||
        other.costMultiplier !== model.costMultiplier ||
        (other.inputCU === model.inputCU && other.outputCU === model.outputCU)) continue
    if (other.inputCU <= model.inputCU && other.outputCU <= model.outputCU) cheaper = true
    if (other.inputCU >= model.inputCU && other.outputCU >= model.outputCU) dearer = true
  }
  if (cheaper && dearer) return '价格适中'
  return cheaper ? '价格较高' : dearer ? '价格较低' : '按量计价'
}

// A receipt correction keeps the original row. Older hosts without a
// call ID still have one independent receipt for each batch.
export function summarize(receipts: ModelReport[]) {
  const calls = new Map(receipts.map((call, i) => [call.callId || i, call]))
  const models = new Set<string>()
  let total = 0
  let reported = 0
  for (const { model, quotaConsumed } of calls.values()) {
    if (model?.trim()) models.add(model)
    if (known(quotaConsumed)) {
      total += quotaConsumed
      reported++
    }
  }
  return { reports: [...calls.values()], reported, total, models: [...models] }
}
