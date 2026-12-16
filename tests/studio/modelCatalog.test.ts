import { expect, test } from 'vitest'
import type { ModelInfo } from '../../src/contracts'
import { modelCatalog } from '../../src/studio/models'

function model(modelName: string, displayName: string, vision = false): ModelInfo {
  return { modelName, displayName, isUserPreferred: false, vision }
}

const list = [
  model('qwen3.10-plus', 'Qwen3.10 Plus'),
  model('google/gemini-3.1-flash-image-preview', 'Gemini 3.1 Flash Image (Nano Banana 2)', true),
  model('anthropic/claude-sonnet-5', 'Claude Sonnet 5'),
  model('qwen3.8-flash', 'Qwen3.8 Flash', true),
  model('google/gemini-2.5-pro', 'Gemini 2.5 Pro', true),
  model('anthropic/claude-opus-4.5', 'Claude Opus 4.5'),
]

test('keeps model families together, naturally sorts versions, and never mutates the host directory', () => {
  const { families, matches } = modelCatalog(list)
  expect(families).toEqual(['Claude', 'Gemini', 'Qwen'])
  expect(matches.map(m => m.displayName)).toEqual([
    'Claude Opus 4.5', 'Claude Sonnet 5', 'Gemini 2.5 Pro',
    'Gemini 3.1 Flash Image (Nano Banana 2)', 'Qwen3.8 Flash', 'Qwen3.10 Plus',
  ])
  expect(list[0].modelName).toBe('qwen3.10-plus')
  expect(matches.at(-1)).toBe(list[0])
})

test('Chinese aliases, mixed-case IDs and abbreviated or full-width version strings match', () => {
  for (const query of ['千问 Flash', 'ＱＷＥＮ３．８', '通义 视觉', 'qwen-3.8-flash']) {
    expect(modelCatalog(list, query).matches).toEqual([list[3]])
  }
  expect(modelCatalog(list, 'GOOGLE/GEMINI-2.5').matches).toEqual([list[4]])
  expect(modelCatalog(list, '谷歌 nano').matches).toEqual([list[1]])
  expect(modelCatalog(list, '克劳德 opus').matches).toEqual([list[5]])
})

test('series filter intersects keywords without removing other series choices', () => {
  const found = modelCatalog(list, 'flash', 'Gemini')
  expect(found.matches).toEqual([list[1]])
  expect(found.families).toEqual(['Claude', 'Gemini', 'Qwen'])
  expect(modelCatalog(list, 'flash', 'Claude').matches).toEqual([])
  expect(modelCatalog(list, '', 'Claude').matches).toEqual([list[5], list[2]])
  expect(modelCatalog([]).groups).toEqual([])
})

test('new series and duplicate Chinese names retain distinct naturally ordered IDs', () => {
  const a = model('vendor/future-10', '天河模型')
  const b = model('vendor/future-2', '天河模型')
  const c = model('openai/gpt-5', 'OpenAI GPT-5')
  expect(modelCatalog([a, c, b], '天河').groups).toEqual([{ name: '天河模型', models: [b, a] }])
  expect(modelCatalog([a, c, b], 'vendor/future-10').matches).toEqual([a])
})
