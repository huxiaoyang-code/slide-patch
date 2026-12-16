import { expect, test, vi } from 'vitest'
import { chosenModel, readChoice, readModels, sceneModels, thinkingModes } from '../../src/ai/models'
import type { ModelChoice, ModelScene } from '../../src/contracts'
import type { NamespaceStorage } from '../../src/drafts'
import { modelCompletion, type HostLlm } from '../../src/model'

const cheap = { modelName: 'cheap', capabilities: { supportsStructuredOutput: true },
  pricing: { unit: 'per_million_tokens', inputCU: 0, outputCU: 1 } }
const writer = { modelName: 'writer', displayName: '长文', capabilities: { maxOutputTokens: 800 } }
const input = { messages: [{ role: 'user' as const, content: '试点复盘' }], maxTokens: 1200 }
const host = () => ({
  catalog: vi.fn<NonNullable<HostLlm['catalog']>>().mockResolvedValue({ models: [cheap, writer] }),
  complete: vi.fn<HostLlm['complete']>().mockResolvedValue({}),
})

test('skip invalid names, keep the first entry and drop malformed capability and price fields', () => {
  expect(readModels({ models: [writer] })).toEqual([])
  const models = readModels([
    null, {}, { modelName: 7 }, { modelName: '  ' }, { modelName: 'a\u200bb' }, { modelName: 'a'.repeat(257) },
    { ...cheap, modelName: ' cheap ', pricing: { ...cheap.pricing, costMultiplier: 1.5 }, internal: 'ignore' },
    { modelName: 'cheap', capabilities: { supportsVision: true } },
    { modelName: 'unknown', displayName: '', isUserPreferred: 'yes',
      capabilities: { contextLength: 0, maxOutputTokens: 1.5, supportsStructuredOutput: 1 },
      pricing: { inputCU: -1, outputCU: Infinity, costMultiplier: '2' } },
    { modelName: 'image', pricing: { unit: 'per_image', inputCU: 12, outputCU: 34 } },
  ])
  expect(models).toEqual([
    { modelName: 'cheap', displayName: 'cheap', isUserPreferred: false,
      structured: true, inputCU: 0, outputCU: 1, costMultiplier: 1.5 },
    { modelName: 'unknown', displayName: 'unknown', isUserPreferred: false },
    { modelName: 'image', displayName: 'image', isUserPreferred: false },
  ])
})

test('only an explicit boolean vision capability qualifies, regardless of preference or model name', () => {
  const models = readModels([
    { ...writer, isUserPreferred: true }, { modelName: 'vision', capabilities: { supportsVision: 'true' } },
    { modelName: 'no', capabilities: { supportsVision: false } },
    { modelName: 'yes', capabilities: { supportsVision: true } },
  ])
  expect(sceneModels(models, 'generate')).toEqual(models)
  expect(sceneModels(models, 'rewrite')).toEqual(models)
  const eligible = sceneModels(models, 'vision')
  expect(eligible.map(m => m.modelName)).toEqual(['yes'])
  expect(chosenModel(models, '')?.modelName).toBe('writer')
  expect(chosenModel(eligible, '')).toBeUndefined()
  expect(chosenModel(eligible, 'writer')).toBeUndefined()
  expect(chosenModel(eligible, 'yes')?.modelName).toBe('yes')
})

test('thinking controls follow supported efforts and never offer off for mandatory reasoning', () => {
  function modes(thinking: unknown) {
    return thinkingModes(readModels([{ modelName: 'text', capabilities: { thinking } }])[0])
  }
  expect(thinkingModes()).toEqual(['default'])
  expect(modes(undefined)).toEqual(['default'])
  expect(modes({ supported: false, efforts: ['high'] })).toEqual(['default'])
  expect(modes(true)).toEqual(['default', 'off', 'low', 'medium', 'high'])
  expect(modes({ supported: true, efforts: ['high', 'unknown', 'low', 'low'] }))
    .toEqual(['default', 'off', 'low', 'high'])
  expect(modes({ mandatory: true, supportedEfforts: ['medium'] })).toEqual(['default', 'medium'])
  expect(modes({ canDisable: false, efforts: ['high'] })).toEqual(['default', 'high'])
})

test('explicit Anna default sends no model hint even with a cheap structured model in the cache', async () => {
  const llm = host()
  const run = modelCompletion(llm)
  await run.models!.list()
  await run({ ...input, modelName: '' })
  expect(llm.complete).toHaveBeenCalledExactlyOnceWith(input)
  expect(llm.catalog).toHaveBeenCalledExactlyOnceWith({ serviceType: 'text' })
})

test('a mandatory Anna default receives room for reasoning without a model hint or another discovery', async () => {
  const llm = host()
  llm.catalog.mockResolvedValue({ models: [{
    modelName: 'deep', isUserPreferred: true,
    capabilities: { thinking: { mandatory: true }, maxOutputTokens: 3000 },
  }] })
  const run = modelCompletion(llm)
  await run.models!.list()
  await run({ ...input, modelName: '' })
  expect(llm.complete).toHaveBeenCalledExactlyOnceWith({ ...input, maxTokens: 3000 })
  expect(llm.catalog).toHaveBeenCalledOnce()
})

test('manual choice sends a hint, strips the local field and only reduces an oversized token limit', async () => {
  const llm = host()
  const run = modelCompletion(llm)
  const hints = [{ name: 'writer' }]
  await run({ ...input, modelName: 'writer', thinking: { effort: 'high' } })
  await run({ ...input, modelName: 'writer', maxTokens: 200, thinking: false })
  expect(llm.complete.mock.calls).toEqual([
    [{ ...input, maxTokens: 800, thinking: { effort: 'high' }, modelPreferences: { hints } }],
    [{ ...input, maxTokens: 200, thinking: false, modelPreferences: { hints } }],
  ])
  expect(llm.catalog).toHaveBeenCalledOnce()
})

test('refresh invalidates a missing model and fails before requesting a paid completion', async () => {
  const llm = host()
  const run = modelCompletion(llm)
  expect(await run.models!.list()).toHaveLength(2)
  llm.catalog.mockResolvedValue({ models: [cheap] })
  await run.models!.list(true)
  await expect(run({ ...input, modelName: 'writer' })).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' })
  expect(llm.complete).not.toHaveBeenCalled()
  expect(llm.catalog).toHaveBeenCalledTimes(2)
})

test('concurrent discovery shares a failure, then a later lookup can retry an empty or failed catalog', async () => {
  const llm = host()
  llm.catalog.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ models: [null] })
  const run = modelCompletion(llm)
  const directory = run.models!
  expect(await Promise.all([directory.list(), directory.list()])).toEqual([[], []])
  expect(llm.catalog).toHaveBeenCalledOnce()
  await expect(run({ ...input, modelName: 'writer' })).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' })
  expect(llm.complete).not.toHaveBeenCalled()
  expect(await directory.list()).toHaveLength(2)
  await directory.list()
  expect(llm.catalog).toHaveBeenCalledTimes(3)
})

function storage() {
  const values = new Map<string, string>()
  const get = vi.fn<NamespaceStorage['get']>(async ({ key }) => ({ exists: values.has(key), value: values.get(key) }))
  const set = vi.fn<NamespaceStorage['set']>(async ({ key, value }) => { values.set(key, value) })
  return { get, set }
}

const preferences: Record<ModelScene, ModelChoice> = {
  generate: { modelName: 'writer', thinking: 'high' },
  rewrite: { modelName: 'editor', thinking: 'off' },
  vision: { modelName: 'reader', thinking: 'medium' },
}

test('scene preferences survive reopening independently, with no request data or credentials stored', async () => {
  const store = storage()
  const open = () => modelCompletion(host(), async () => store).models!
  const first = open()
  expect(await first.load('generate')).toEqual({ modelName: '', thinking: 'default' })
  const scenes: ModelScene[] = ['generate', 'rewrite', 'vision']
  for (const scene of scenes) {
    const choice = { ...preferences[scene], material: 'private', token: 'do-not-store' }
    await first.save(scene, choice)
  }
  const reopened = open()
  for (const scene of scenes) expect(await reopened.load(scene)).toEqual(preferences[scene])
  expect(store.set.mock.calls.map(([entry]) => JSON.parse(entry.value))).toEqual(Object.values(preferences))
  expect(readChoice({ modelName: 'writer', thinking: 'invalid' })).toEqual({ modelName: '', thinking: 'default' })
})

function gate() {
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  return { pending, release }
}

test('late reads and delayed writes cannot undo a newer selection, including after reopening', async () => {
  const store = storage()
  const open = () => modelCompletion(host(), async () => store).models!
  const directory = open()
  const read = gate()
  const write = gate()
  const started = gate()
  store.get.mockImplementationOnce(async () => {
    await read.pending
    return { exists: true, value: JSON.stringify(preferences.vision) }
  })
  const persist = store.set.getMockImplementation()!
  store.set.mockImplementationOnce(async args => {
    started.release()
    await write.pending
    return persist(args)
  })
  const oldRead = directory.load('generate')
  const first = directory.save('generate', preferences.generate)
  await started.pending
  const next = { ...preferences.rewrite }
  const last = directory.save('generate', next)
  next.modelName = 'mutated'
  read.release()
  expect(await oldRead).toEqual(preferences.rewrite)
  expect(await directory.load('generate')).toEqual(preferences.rewrite)
  expect(store.set).toHaveBeenCalledOnce()
  write.release()
  await Promise.all([first, last])
  expect(await open().load('generate')).toEqual(preferences.rewrite)
})

test('a failed write is reported and does not prevent the next choice from being saved', async () => {
  const store = storage()
  store.set.mockRejectedValueOnce(new Error('offline'))
  const open = () => modelCompletion(host(), async () => store).models!
  const directory = open()
  await expect(directory.save('rewrite', preferences.generate)).rejects.toThrow('offline')
  await directory.save('rewrite', preferences.rewrite)
  expect(await open().load('rewrite')).toEqual(preferences.rewrite)
})
