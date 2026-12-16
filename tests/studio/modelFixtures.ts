import type { AiPort } from '../../src/contracts'
import type { ModelInfo, StudioAI } from '../../src/studio/models'

const unit = '每百万 token'
const models: ModelInfo[] = [
  { id: 'demo-sprout', name: '青芽轻量', preferred: true,
    capabilities: { structuredOutput: true, maxOutputTokens: 8192, contextTokens: 32768 },
    pricing: { input: 2, output: 6, unit } },
  { id: 'demo-cone', name: '松塔长文',
    capabilities: { structuredOutput: true, maxOutputTokens: 16384, contextTokens: 131072 },
    pricing: { input: 4, output: 12, unit } },
  { id: 'demo-sail', name: '墨帆实验',
    capabilities: { structuredOutput: true, maxOutputTokens: 12288, contextTokens: 65536 } },
  { id: 'demo-crane', name: '小纸鹤',
    capabilities: { structuredOutput: false, maxOutputTokens: 2048, contextTokens: 8192 },
    pricing: { input: 1, output: 3, unit } },
]

// Deterministic local receipts, independent of the displayed example rates.
export function withModels(ai: AiPort): StudioAI {
  return {
    async listModels(task) {
      return structuredClone(models).map(model => task === 'generate' && model.id === 'demo-crane'
        ? { ...model, unavailable: '仅支持改写' } : model)
    },
    async generate(request, { modelId, onReceipt, ...controls } = {}) {
      const plan = await ai.generate(request, controls)
      const end = Math.min(request.pageCount, plan.pages.length)
      for (let first = (controls.resume?.pages.length ?? 0) + 1; first <= end; first += 10) {
        const model = modelId ?? models[Math.floor((first - 1) / 10) % 2].id
        onReceipt?.({ callId: crypto.randomUUID(), model, first, last: Math.min(first + 9, end), quotaConsumed: 1.25 })
      }
      return plan
    },
    async rewrite(request, { modelId, onReceipt } = {}) {
      const changes = await ai.rewrite(request)
      onReceipt?.({ callId: crypto.randomUUID(), model: modelId ?? models[0].id, quotaConsumed: 0.25 })
      return changes
    },
  }
}
