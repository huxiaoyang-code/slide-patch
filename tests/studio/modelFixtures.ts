import type { AiPort, ModelInfo } from '../../src/contracts'
import { readChoice } from '../../src/ai/models'

const models: ModelInfo[] = [
  { modelName: 'demo-sprout', displayName: '青芽轻量', isUserPreferred: true,
    structured: true, maxOutputTokens: 8192, contextLength: 32768, inputCU: 2, outputCU: 6 },
  { modelName: 'demo-cone', displayName: '松塔长文', isUserPreferred: false,
    structured: true, maxOutputTokens: 16384, contextLength: 131072, inputCU: 4, outputCU: 12,
    thinking: { supported: true, mandatory: false, efforts: ['low', 'medium', 'high'] } },
  { modelName: 'demo-sail', displayName: '墨帆实验', isUserPreferred: false,
    structured: true, maxOutputTokens: 12288, contextLength: 65536 },
  { modelName: 'demo-crane', displayName: '小纸鹤', isUserPreferred: false,
    structured: false, maxOutputTokens: 2048, contextLength: 8192, inputCU: 1, outputCU: 3,
    thinking: { supported: true, mandatory: false, efforts: ['low'] } },
]

// Deterministic local receipts, independent of the displayed example rates.
export function withModels(ai: AiPort): AiPort {
  return {
    models: {
      async list() { return structuredClone(models) },
      async load(task) { return readChoice(JSON.parse(localStorage.getItem('demo:model:' + task) ?? 'null')) },
      async save(task, choice) { localStorage.setItem('demo:model:' + task, JSON.stringify(choice)) },
    },
    async generate(request, { choice, onReport, ...controls } = {}) {
      const plan = await ai.generate(request, controls)
      const end = Math.min(request.pageCount, plan.pages.length)
      for (let first = (controls.resume?.pages.length ?? 0) + 1; first <= end; first += 10) {
        const model = choice?.modelName || models[Math.floor((first - 1) / 10) % 2].modelName
        onReport?.({ callId: crypto.randomUUID(), model, first, last: Math.min(first + 9, end), quotaConsumed: 1.25,
          requestedModel: choice?.modelName, requestedThinking: choice?.thinking })
      }
      return plan
    },
    async rewrite(request, { choice, onReport } = {}) {
      const changes = await ai.rewrite(request)
      onReport?.({ callId: crypto.randomUUID(), model: choice?.modelName || models[0].modelName,
        requestedModel: choice?.modelName, requestedThinking: choice?.thinking, quotaConsumed: 0.25 })
      return changes
    },
  }
}
