import type { ModelInfo, ModelReport } from '../contracts'

const alphabetical = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const seriesNames = [
  ['Claude', '克劳德', 'Anthropic'], ['DeepSeek', '深度求索'], ['Gemini', '谷歌', '双子座', 'Google'],
  ['GLM', '智谱'], ['GPT', 'ChatGPT', 'OpenAI'], ['Kimi', '月之暗面', 'Moonshot'],
  ['MiniMax', '稀宇'], ['MiMo', '小米', 'Xiaomi'], ['Qwen', '通义千问', '千问', '阿里'],
]

// The directory exposes a name and ID, but not a family field. Prefer the
// model stem over the provider prefix ("google/gemini-..." and "Qwen3.8").
function series(model: ModelInfo) {
  const stem = (value: string) => value.split('/').at(-1)?.trim().match(/^\p{L}+/u)?.[0]
  const id = stem(model.modelName)
  const label = stem(model.displayName)
  const match = seriesNames.find(([name]) => name.toLowerCase() === id?.toLowerCase()) ??
    seriesNames.find(names => names.some(name => name.toLowerCase() === label?.toLowerCase()))
  return match ?? [label || id || model.displayName]
}

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

export function modelCatalog(models: ModelInfo[], query = '', family = '') {
  const terms = query.split(/\s+/).map(normalize).filter(Boolean)
  const byFamily = new Map<string, { name: string; models: ModelInfo[] }>()
  const ordered = [...models].sort((a, b) => alphabetical.compare(a.displayName, b.displayName) ||
    alphabetical.compare(a.modelName, b.modelName))
  for (const model of ordered) {
    const names = series(model)
    const key = names[0].toLowerCase()
    const group = byFamily.get(key) ?? { name: names[0], models: [] }
    byFamily.set(key, group)
    if (family && group.name !== family) continue
    const keywords = [model.displayName, model.modelName, ...names, model.vision ? '视觉 vision' : '',
      model.thinking?.supported ? '推理' : ''].map(normalize).join(' ')
    if (terms.every(term => keywords.includes(term))) group.models.push(model)
  }
  const all = [...byFamily.values()].sort((a, b) => alphabetical.compare(a.name, b.name))
  const groups = all.filter(group => group.models.length)
  return { families: all.map(g => g.name), groups, matches: groups.flatMap(g => g.models) }
}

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
