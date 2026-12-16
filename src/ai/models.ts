import { z } from 'zod'
import type { Effort, ModelChoice, ModelInfo, ModelScene, ThinkingMode } from '../contracts'

const efforts: Effort[] = ['low', 'medium', 'high']
const name = z.string().trim().min(1).max(256).regex(/^[^\p{Cc}\p{Cf}]+$/u)
const flag = z.boolean().optional().catch(undefined)
const tokens = z.int().positive().optional().catch(undefined)
const price = z.number().nonnegative().optional().catch(undefined)
const thinking = z.object({
  supported: flag, mandatory: flag, canDisable: flag,
  efforts: z.array(z.string()).optional(), supportedEfforts: z.array(z.string()).optional(),
})
const entry = z.object({
  modelName: name, displayName: name.optional().catch(undefined), isUserPreferred: flag,
  capabilities: z.object({
    supportsVision: flag, supportsStructuredOutput: flag, contextLength: tokens, maxOutputTokens: tokens,
    thinking: z.union([z.boolean(), thinking]).optional().catch(undefined),
  }).optional().catch(undefined),
  pricing: z.object({
    unit: z.string().optional(), inputCU: price, outputCU: price, costMultiplier: price,
  }).optional().catch(undefined),
})

function readThinking(value: boolean | z.infer<typeof thinking> | undefined): ModelInfo['thinking'] {
  if (typeof value === 'boolean') return { supported: value, mandatory: false, efforts: value ? efforts : [] }
  if (!value) return
  const levels = value.efforts ?? value.supportedEfforts
  const mandatory = value.mandatory === true || value.canDisable === false
  if (value.supported === undefined && !levels && !mandatory) return
  const supported = value.supported !== false
  return { supported, mandatory: supported && mandatory,
    efforts: supported ? efforts.filter(e => !levels || levels.includes(e)) : [] }
}

// Ignore unknown provider fields. In particular an absent vision flag is not permission to send an image.
export function readModels(raw: unknown): ModelInfo[] {
  if (!Array.isArray(raw)) return []
  const models = new Map<string, ModelInfo>()
  for (const item of raw) {
    const parsed = entry.safeParse(item)
    if (!parsed.success) continue
    const { modelName, displayName, isUserPreferred, capabilities: caps, pricing } = parsed.data
    if (models.has(modelName)) continue
    const tokenPrice = !pricing?.unit || pricing.unit === 'per_million_tokens' ? pricing : undefined
    models.set(modelName, {
      modelName, displayName: displayName ?? modelName, isUserPreferred: !!isUserPreferred,
      vision: caps?.supportsVision, structured: caps?.supportsStructuredOutput,
      contextLength: caps?.contextLength, maxOutputTokens: caps?.maxOutputTokens,
      thinking: readThinking(caps?.thinking),
      costMultiplier: pricing?.costMultiplier, inputCU: tokenPrice?.inputCU, outputCU: tokenPrice?.outputCU,
    })
  }
  return [...models.values()]
}

export function sceneModels(models: ModelInfo[], scene: ModelScene) {
  return scene === 'vision' ? models.filter(m => m.vision === true) : models
}

export function chosenModel(models: ModelInfo[], modelName: string) {
  return models.find(m => modelName ? m.modelName === modelName : m.isUserPreferred)
}

export function thinkingModes(model?: ModelInfo): ThinkingMode[] {
  const modes: ThinkingMode[] = ['default']
  const config = model?.thinking
  if (config?.supported) {
    if (!config.mandatory) modes.push('off')
    modes.push(...config.efforts)
  }
  return modes
}

export const defaultChoice: ModelChoice = { modelName: '', thinking: 'default' }
const preference = z.object({
  modelName: z.union([name, z.literal('')]), thinking: z.enum(['default', 'off', 'low', 'medium', 'high']),
})
export function readChoice(value: unknown): ModelChoice {
  const parsed = preference.safeParse(value)
  return parsed.success ? parsed.data : { ...defaultChoice }
}
