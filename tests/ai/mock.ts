import { vi } from 'vitest'
import type { Complete, CreateAI } from '../../src/contracts'
import { createAI } from '../../src/ai'
import { samplePlan, shorter } from '../shared/sample'

export const material = '本周门店系统升级试点，80% 的门店已完成。复核库存同步，验证退款和跨店退换，店长只需复查差异项。'
export const request = { pageCount: 6, audience: '区域负责人', material }
export const suggestion = [{ grantId: 'a', value: shorter }]

export function reply(output: unknown, stopReason = 'endTurn') {
  return {
    role: 'assistant', model: 'mock', stopReason,
    content: { type: 'text', text: JSON.stringify(output) },
    usage: { inputTokens: 100, outputTokens: 330, totalTokens: 430 },
    _meta: { quotaConsumed: 0.25, latencyMs: 80 },
  }
}

export function mockAI(response: unknown = reply(samplePlan())) {
  const complete = vi.fn<Complete>().mockResolvedValue(response)
  const onUsage = vi.fn<NonNullable<Parameters<CreateAI>[1]>>()
  return { ai: createAI(complete, onUsage), complete, onUsage }
}
