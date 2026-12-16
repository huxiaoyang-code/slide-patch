import type { Complete, ModelChoice, ModelControls, ModelReport, Usage } from '../contracts'

type Sampling = Pick<Parameters<Complete>[0], 'temperature' | 'thinking'>
export type Ask = (systemPrompt: string, input: object, maxTokens: number, sampling?: Sampling, controls?: ModelControls & { images?: string[]; agent?: boolean }) => Promise<unknown>

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function hostError(error: unknown) {
  const { code, name, message, errorCode, data, details } = record(error)
  const codes = [code, name, message, errorCode, record(data).errorCode,
    record(details).errorCode, record(details).code, error].filter(v => typeof v === 'string')
  if (codes.includes('MODEL_UNAVAILABLE')) return new Error('所选模型已不可用，请刷新目录并重新选择。未发送生成请求。')
  if (codes.includes('APP_MODEL_NOT_VISION_CAPABLE') || code === -32019) {
    return new Error('Anna 实际使用的模型无法理解图片，请改选支持视觉的模型。')
  }
  if (codes.some(v => /^(?:APP_(?:ERR_)?)?QUOTA_EXCEEDED$/i.test(v)) || code === 429) {
    const quota = [record(details), record(data)].find(q => [q.requiredCu, q.remainingCu]
      .every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0))
    return new Error(quota
      ? 'Anna 额度不足。预检需要 ' + quota.requiredCu + ' CU，剩余 ' + quota.remainingCu + ' CU。可降低思考强度或缩小任务。'
      : 'Anna 额度不足，请检查剩余额度或缩小本次任务。')
  }
  if (codes.some(v => /^(?:APP_(?:ERR_)?)?NOT_GRANTED$|^not_implemented$/i.test(v))) {
    return new Error('当前无法使用 Anna AI，请检查应用权限和模型设置。')
  }
  if (codes.some(v => /^(?:wait_)?timeout(?:error)?$/i.test(v))) {
    return new Error('Anna 响应超时，请先确认用量再决定是否重试。')
  }
  if (codes.some(v => /^APP_PROVIDER_ERROR$/i.test(v))) {
    return new Error('Anna 当前模型暂不可用，请检查 Anna 模型设置或稍后再试。未自动重试。')
  }
  // Provider errors can contain request data. Never forward them to the UI.
  return new Error('Anna AI 请求失败，请检查网络和模型设置。未自动重试。')
}

function readUsage(reply: Record<string, unknown>): Usage {
  const { quotaConsumed, latencyMs } = record(reply._meta)
  const { outputTokens } = record(reply.usage)
  const usage: Usage = {}
  if (typeof quotaConsumed === 'number' && Number.isFinite(quotaConsumed) && quotaConsumed >= 0) {
    usage.quotaConsumed = quotaConsumed
  }
  if (typeof latencyMs === 'number' && Number.isFinite(latencyMs) && latencyMs >= 0) {
    usage.latencyMs = latencyMs
  }
  if (typeof outputTokens === 'number' && Number.isSafeInteger(outputTokens) && outputTokens >= 0) {
    usage.outputTokens = outputTokens
  }
  return usage
}

function reportOf(reply: Record<string, unknown>, callId: string, choice?: ModelChoice): ModelReport {
  const report: ModelReport = { ...readUsage(reply), callId }
  const usage = record(reply.usage)
  const meta = record(reply._meta)
  const thinking = record(meta.thinking)
  const effective = record(thinking.effective)
  const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined
  if (choice?.modelName) report.requestedModel = choice.modelName
  if (choice) report.requestedThinking = choice.thinking
  if (typeof reply.model === 'string' && /^[^\p{Cc}\p{Cf}]{1,256}$/u.test(reply.model.trim())) {
    report.model = reply.model.trim()
  }
  report.inputTokens = count(usage.inputTokens)
  report.reasoningTokens = count(usage.reasoningTokens)
  report.effectiveTokens = count(record(meta.maxTokens).effective)
  if (typeof thinking.applied === 'boolean') report.applied = thinking.applied
  if (typeof effective.enabled === 'boolean') report.thinking = effective.enabled
  if (typeof effective.effort === 'string' && /^(minimal|low|medium|high|xhigh|max)$/.test(effective.effort)) {
    report.effort = effective.effort
  }
  return report
}

function parseOutput(text: string): unknown {
  let fields = 0
  const result: unknown = JSON.parse(text, (key, value: unknown) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) fields += Object.keys(value).length
    // Reject broken UTF-16 and characters illegal in PPTX XML.
    if (typeof value === 'string' && /[\p{Cs}\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(value)) {
      throw new Error()
    }
    // Layout, selection offsets and the edit engine all use LF. Grant IDs are opaque.
    return typeof value === 'string' && key !== 'grantId' ? value.replace(/\r\n?/g, '\n') : value
  })
  // JSON.parse keeps only the last duplicate key. In valid JSON every colon
  // outside a quoted string introduces exactly one field, even for escaped IDs.
  const syntax = text.replace(/"(?:[^"\\]|\\.)*"/g, '')
  if ((syntax.match(/:/g)?.length ?? 0) !== fields) throw new Error()
  return result
}

export class InvalidToolReply extends Error {}

function readResult(reply: Record<string, unknown>, agent = false): unknown {
  switch (reply.stopReason) {
    case 'endTurn': break
    case 'maxTokens': throw new Error(record(reply.usage).reasoningTokens
      ? '推理占用了输出额度，正文被截断。请降低思考强度或缩小任务后再试。'
      : 'AI 输出被截断，请减少页数或缩小选区后重试。')
    case 'contentFilter': throw new Error('内容被模型过滤，请调整材料或指令。')
    case 'toolUse': throw new Error('模型请求调用工具，本次任务只接受文字结果。')
    default: throw new Error('Anna 未确认输出完成，已停止处理。')
  }
  const { type, text } = record(reply.content)
  if ((reply.role !== undefined && reply.role !== 'assistant') || type !== 'text'
    || typeof text !== 'string' || !text.trim() || text.length > 65_536) {
    throw new Error('Anna 返回的文字为空、过长或格式异常。')
  }
  try {
    const fenced = agent && /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/i.exec(text)
    return parseOutput(fenced ? fenced[1] : text)
  } catch {
    if (agent) throw new InvalidToolReply('请返回单个完整的 JSON 对象。勿使用代码围栏、重复键、注释或原始换行。')
    throw new Error('AI 返回的 JSON 不完整或格式错误，请调整指令后重试。')
  }
}

export function createCompletion(complete: Complete, onUsage?: (usage: Usage) => void): Ask {
  const pending = new Map<string, ReturnType<typeof invoke>>()

  async function invoke(systemPrompt: string, content: string, maxTokens: number, sampling: Sampling & { modelName?: string; images?: string[] }) {
    const callId = crypto.randomUUID()
    let reply
    try {
      reply = record(await complete({
        systemPrompt, messages: [{ role: 'user', content }], maxTokens,
        ...sampling,
      }))
    } catch (error) {
      throw hostError(error)
    }
    // A filtered, truncated or malformed response may already have been billed.
    // Missing fields stay unknown. A failing observer must not discard a paid answer.
    if (onUsage) {
      const usage = readUsage(reply)
      void Promise.resolve().then(() => onUsage(usage)).catch(() => { /* Best effort. */ })
    }
    return { reply, callId }
  }

  return async (systemPrompt, input, maxTokens, sampling, controls) => {
    const content = JSON.stringify(input)
    if (content.length > (controls?.agent ? 120_000 : 24_000)) throw new Error('请求数据过长，请精简材料或分批选择文字。')
    const choice = controls?.choice && { ...controls.choice }
    const options: Sampling & { modelName?: string; images?: string[] } = { ...sampling }
    if (controls?.images?.length) options.images = controls.images
    if (complete.models) options.modelName = ''
    if (choice) {
      options.modelName = choice.modelName
      const mode = choice.thinking
      if (mode === 'default') delete options.thinking
      else if (mode === 'off') options.thinking = false
      else {
        options.thinking = { effort: mode }
        // Some providers count reasoning against the same output cap as the JSON.
        maxTokens = Math.min(8192, maxTokens + { low: 1024, medium: 2048, high: 4096 }[mode])
      }
    }
    const key = JSON.stringify([systemPrompt, content, maxTokens, options])
    let result = pending.get(key)
    if (!result) {
      result = invoke(systemPrompt, content, maxTokens, options).finally(() => pending.delete(key))
      pending.set(key, result)
    }
    const { reply, callId } = await result
    // A shared completion is billed once. Each task still needs its own route and usage receipt.
    try { controls?.onReport?.(reportOf(reply, callId, choice)) } catch { /* A UI observer cannot invalidate an answer. */ }
    return readResult(reply, controls?.agent)
  }
}
