import { expect, test } from 'vitest'
import { priceHint, summarize, type CallReceipt, type ModelInfo } from '../../src/studio/models'

function model(id: string, input: number, output: number, unit = 'CU'): ModelInfo {
  return { id, name: id, pricing: { input, output, unit } }
}

test('relative prices require a lower rate on one side and no increase on the other', () => {
  const low = model('low', 0, 2)
  const mid = model('mid', 1, 2)
  const high = model('high', 1, 3)
  const list = [mid, high, low]
  expect(priceHint(low, list)).toBe('价格较低')
  expect(priceHint(mid, list)).toBe('价格适中')
  expect(priceHint(high, list)).toBe('价格较高')
})

test('ties, crossed rates, incompatible units and unusable offers give no ranking', () => {
  const current = model('current', 2, 4)
  expect(priceHint(current, [
    current, model('same', 2, 4), model('crossed', 1, 5), model('other', 1, 1, 'USD'),
    { ...model('disabled', 5, 6), unavailable: '暂不可用' },
    { id: 'partial', name: 'partial', pricing: { input: 1, unit: 'CU' } },
    model('invalid', -1, 2),
  ])).toBe('按量计价')
})

test('missing or invalid prices are unknown, not zero', () => {
  const invalid: ModelInfo[] = [
    { id: 'none', name: 'none' },
    { id: 'partial', name: 'partial', pricing: { output: 1, unit: 'CU' } },
    model('negative', -1, 2), model('nan', 1, NaN), model('empty', 1, 2, ''),
  ]
  for (const item of invalid) expect(priceHint(item, invalid)).toBe('价格未知')
})

test('counts calls once using the last receipt, including reported zero and only known model IDs', () => {
  const receipts: CallReceipt[] = [
    { callId: 'a', model: 'old', quotaConsumed: 99 },
    { callId: 'a', model: 'z', quotaConsumed: 0.1 },
    { callId: 'b', model: 'a', quotaConsumed: 0 },
    { callId: 'c', model: 'z', quotaConsumed: 0.2 },
    { callId: 'd', model: '' },
    { callId: 'e', quotaConsumed: NaN },
    { callId: 'f', quotaConsumed: -1 },
    { callId: 'g', quotaConsumed: Infinity },
  ]
  const result = summarize(receipts)
  expect(result).toMatchObject({ count: 7, reported: 3, models: ['z', 'a'] })
  expect(result.total).toBeCloseTo(0.3)
})
