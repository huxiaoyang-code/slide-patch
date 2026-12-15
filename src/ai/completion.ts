import type { Complete, Usage } from '../contracts'

type Sampling = Pick<Parameters<Complete>[0], 'temperature' | 'thinking'>
export type Ask = (systemPrompt: string, input: object, maxTokens: number, sampling?: Sampling) => Promise<unknown>

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function hostError(error: unknown) {
  const { code, name, message } = record(error)
  const codes = [code, name, message, error].filter(v => typeof v === 'string')
  if (codes.some(v => /^(?:APP_(?:ERR_)?)?QUOTA_EXCEEDED$/i.test(v)) || code === 429) {
    return new Error('Anna 额度不足，请检查剩余额度或缩小本次任务。')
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

function readResult(reply: Record<string, unknown>): unknown {
  switch (reply.stopReason) {
    case 'endTurn': break
    case 'maxTokens': throw new Error('AI 输出被截断，请减少页数或缩小选区后重试。')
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
    return parseOutput(text)
  } catch {
    throw new Error('AI 返回的 JSON 不完整或格式错误，请调整指令后重试。')
  }
}

export function createCompletion(complete: Complete, onUsage?: (usage: Usage) => void): Ask {
  const pending = new Map<string, Promise<unknown>>()

  async function invoke(systemPrompt: string, content: string, maxTokens: number, sampling?: Sampling) {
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
    return readResult(reply)
  }

  return (systemPrompt, input, maxTokens, sampling) => {
    const content = JSON.stringify(input)
    if (content.length > 24_000) throw new Error('请求数据过长，请精简材料或分批选择文字。')
    const key = JSON.stringify([systemPrompt, content, maxTokens, sampling])
    const current = pending.get(key)
    if (current) return current
    const result = invoke(systemPrompt, content, maxTokens, sampling).finally(() => pending.delete(key))
    pending.set(key, result)
    return result
  }
}
