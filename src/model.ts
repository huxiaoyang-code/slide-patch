import type { Complete, ModelChoice, ModelDirectory, ModelInfo, ModelScene } from './contracts'
import type { NamespaceStorage } from './drafts'
import { connectAnna } from './anna'
import { chosenModel, readChoice, readModels } from './ai/models'

type Block = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
type HostRequest = Omit<Parameters<Complete>[0], 'modelName' | 'messages' | 'images'> & {
  messages: { role: 'user' | 'assistant' | 'system'; content: string | Block[] }[]
  modelPreferences?: { hints: { name: string }[] }
}
export type HostLlm = {
  complete(input: HostRequest): Promise<unknown>
  catalog?(options: { serviceType: 'text' }): Promise<{ models: unknown[] }>
}

async function preferenceStorage(): Promise<NamespaceStorage> {
  if (['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) {
    return {
      async get({ key }) {
        const value = localStorage.getItem(key)
        return { exists: value !== null, value }
      },
      async set({ key, value }) { localStorage.setItem(key, value) },
    }
  }
  // Reuse the existing bridge. Anna storage is scoped to the account and app.
  return (await connectAnna()).storage
}

// Never hold the form hostage to discovery or a preferences read on an older host.
async function bounded<T>(request: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([request, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), 5000)
    })])
  } finally { clearTimeout(timer) }
}

function directory(llm: HostLlm, storage: () => Promise<NamespaceStorage>): ModelDirectory & {
  readonly preferred?: ModelInfo
} {
  const key = (scene: ModelScene) => 'slidepatch.model.v1.' + scene
  const choices = new Map<ModelScene, ModelChoice>()
  let writes = Promise.resolve()
  let cache: Promise<ModelInfo[]> | undefined
  let preferred: ModelInfo | undefined
  async function discover() {
    if (!llm.catalog) return []
    const response = await bounded(llm.catalog({ serviceType: 'text' }))
    return readModels(response?.models)
  }
  return {
    get preferred() { return preferred },
    list(refresh) {
      if (!cache || refresh) {
        const current = discover().catch(() => []).then(models => {
          if (cache === current) {
            preferred = chosenModel(models, '')
            if (!models.length) cache = undefined
          }
          return models
        })
        cache = current
      }
      return cache
    },
    async load(scene) {
      const current = choices.get(scene)
      if (current) return { ...current }
      const record = await bounded(storage().then(s => s.get({ key: key(scene) })))
      const value = record.exists && typeof record.value === 'string' ? JSON.parse(record.value) : null
      return choices.get(scene) ?? readChoice(value)
    },
    save(scene, choice) {
      const snapshot = readChoice(choice)
      choices.set(scene, snapshot)
      // Serialize rapid changes so a slow earlier host write cannot win.
      const work = writes.then(async () => {
        const store = await storage()
        await store.set({ key: key(scene), value: JSON.stringify(snapshot) })
      })
      writes = work.catch(() => {})
      return work
    },
  }
}

// Compatibility for integrations without the picker. The studio always sends
// an explicit choice, including '' for Anna's own default (no hint).
function legacyCandidate(models: ModelInfo[], maxTokens: number) {
  if (models.some(m => m.isUserPreferred)) return
  const cost = (m: ModelInfo) => (m.inputCU ?? Infinity) + (m.outputCU ?? Infinity)
  return models.filter(m => m.structured && (m.maxOutputTokens ?? Infinity) >= maxTokens &&
    Number.isFinite(cost(m))).sort((a, b) => cost(a) - cost(b))[0]
}

export function modelCompletion(llm: HostLlm, storage = preferenceStorage): Complete {
  const models = directory(llm, storage)
  const complete: Complete = async ({ modelName, images, ...request }) => {
    // A missing directory must not prevent a plain Anna default call.
    const selected = modelName === '' ? models.preferred
      : modelName === undefined ? legacyCandidate(await models.list(), request.maxTokens)
      : chosenModel(await models.list(), modelName)
    if (modelName && !selected) throw { code: 'MODEL_UNAVAILABLE' }
    if (images?.length && !selected?.vision) throw { code: 'APP_MODEL_NOT_VISION_CAPABLE' }
    if (!selected) return llm.complete(request)
    // A mandatory thinker may exhaust a short rewrite budget before emitting any text.
    const target = selected.thinking?.mandatory && request.thinking === undefined
      ? Math.min(8192, request.maxTokens + 2048) : request.maxTokens
    const maxTokens = Math.min(target, selected.maxOutputTokens ?? Infinity)
    const args: HostRequest = { ...request, maxTokens }
    if (images?.length) {
      const blocks: Block[] = images.map(url => {
        const match = /^data:(image\/(?:png|jpeg|webp));base64,/.exec(url)
        if (!match || url.length > 24 * 1024 * 1024) throw new Error('无效的视觉输入')
        return { type: 'image', data: url.slice(match[0].length), mimeType: match[1] }
      })
      args.messages = request.messages.map(m => m.role !== 'user' ? m :
        { role: 'user', content: [{ type: 'text', text: m.content }, ...blocks] })
    }
    // Send the full catalog ID, including any provider prefix. Anna treats
    // hints as preferences and reports the actual route separately per call.
    if (modelName !== '') args.modelPreferences = { hints: [{ name: selected.modelName }] }
    return llm.complete(args)
  }
  complete.models = models
  return complete
}
