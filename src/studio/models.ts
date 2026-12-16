import type { AiPort, GenerateControls, GenerateRequest, Plan, RewriteRequest, StudioProps } from '../contracts'

// Studio-local proposal until the AI port is agreed. Existing AiPort instances
// remain valid. Selection and receipts are client controls, never prompt data.
export type ModelTask = 'generate' | 'rewrite'
export type ModelInfo = {
  id: string
  name: string
  preferred?: boolean
  unavailable?: string
  capabilities?: { structuredOutput?: boolean; maxOutputTokens?: number; contextTokens?: number }
  pricing?: { input?: number; output?: number; unit: string }
}
export type CallReceipt = {
  callId: string
  model?: string
  quotaConsumed?: number
  first?: number
  last?: number
}
export type ModelControls = {
  modelId?: string
  onReceipt?(receipt: CallReceipt): void
}
export interface StudioAI extends AiPort {
  listModels?(task: ModelTask): Promise<ModelInfo[]>
  generate(request: GenerateRequest, controls?: GenerateControls & ModelControls): Promise<Plan>
  rewrite(request: RewriteRequest, controls?: ModelControls): ReturnType<AiPort['rewrite']>
}
export type StudioPorts = Omit<StudioProps, 'ai'> & { ai: StudioAI }

export function known(value?: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function rates(model: ModelInfo) {
  const p = model.pricing
  if (p?.unit?.trim() && known(p.input) && known(p.output))
    return { input: p.input, output: p.output, unit: p.unit.trim() }
}

// Do not assume a ratio of input to output tokens or compare unlike units.
export function priceHint(model: ModelInfo, list: ModelInfo[]) {
  const a = rates(model)
  if (!a) return '价格未知'
  let cheaper = false
  let dearer = false
  for (const other of list) {
    if (other.unavailable || other.id === model.id) continue
    const b = rates(other)
    if (!b || b.unit !== a.unit || (b.input === a.input && b.output === a.output)) continue
    if (b.input <= a.input && b.output <= a.output) cheaper = true
    if (b.input >= a.input && b.output >= a.output) dearer = true
  }
  if (cheaper && dearer) return '价格适中'
  return cheaper ? '价格较高' : dearer ? '价格较低' : '按量计价'
}

export function summarize(receipts: CallReceipt[]) {
  const calls = new Map(receipts.map(call => [call.callId, call]))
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
  return { count: calls.size, reported, total, models: [...models] }
}

export type ModelReport = {
  requested?: string
  names: Map<string, string>
  calls: CallReceipt[]
}

// A resumed generation keeps the original choice. Each invocation owns its
// callback and snapshots. Never look up the latest model choice from a callback.
export function startReport(
  choice: { id: string; list: ModelInfo[]; blocked?: string } | undefined,
  publish: (report: ModelReport) => void,
  previous?: ModelReport,
) {
  if (!choice) return
  if (choice.blocked) throw new Error(choice.blocked)
  let snapshot: ModelReport = previous ?? {
    requested: choice.id || undefined,
    names: new Map(choice.list.map(m => [m.id, m.name])),
    calls: [],
  }
  const calls = new Map(snapshot.calls.map(call => [call.callId, call]))
  publish(snapshot)
  const controls: ModelControls = {
    ...(snapshot.requested && { modelId: snapshot.requested }),
    onReceipt(call) {
      if (!call?.callId) return
      calls.set(call.callId, { ...call })
      snapshot = { ...snapshot, calls: [...calls.values()] }
      publish(snapshot)
    },
  }
  return { controls, get report() { return snapshot } }
}
