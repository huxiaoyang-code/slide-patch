import type { Complete } from './contracts'

type Model = {
  modelName: string
  isUserPreferred?: boolean
  capabilities?: { supportsStructuredOutput?: boolean; maxOutputTokens?: number }
  pricing?: { inputCU?: number; outputCU?: number }
}
type Hint = { hints: { name: string }[] }

export type HostLlm = {
  complete(input: Parameters<Complete>[0] & { modelPreferences?: Hint }): Promise<unknown>
  catalog?(options: { serviceType: 'text' }): Promise<{ models: Model[] }>
}

// Respect the user's preferred model. With no preference, favor inexpensive
// structured-output models for both JSON contracts. No provider IDs are embedded.
function select(models: Model[], maxTokens: number): Hint | undefined {
  if (models.some(m => m.isUserPreferred)) return
  const price = (m: Model) => (m.pricing?.outputCU ?? Infinity) + (m.pricing?.inputCU ?? Infinity)
  const candidates = models.filter(m => m.modelName && m.capabilities?.supportsStructuredOutput
    && (m.capabilities.maxOutputTokens ?? Infinity) >= maxTokens && Number.isFinite(price(m)))
  const model = candidates.sort((a, b) => price(a) - price(b))[0]
  if (model) return { hints: [{ name: model.modelName }] }
}

export function modelCompletion(llm: HostLlm): Complete {
  let catalog: Promise<Model[]> | undefined
  return async request => {
    catalog ??= (async () => {
      try {
        const data = await llm.catalog?.({ serviceType: 'text' })
        return Array.isArray(data?.models) ? data.models.filter(m => typeof m?.modelName === 'string') : []
      } catch { return [] }
    })()
    const modelPreferences = select(await catalog, request.maxTokens)
    return llm.complete(modelPreferences ? { ...request, modelPreferences } : request)
  }
}
