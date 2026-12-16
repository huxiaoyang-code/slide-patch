import { expect, test } from 'vitest'
import type { ModelInfo, ModelReport } from '../../src/contracts'
import { priceHint, summarize } from '../../src/studio/models'

function model(id: string, inputCU?: number, outputCU?: number, costMultiplier?: number): ModelInfo {
  return { modelName: id, displayName: id, inputCU, outputCU, costMultiplier, isUserPreferred: false }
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

test('ties, crossed rates, different multipliers and invalid prices give no ranking', () => {
  const current = model('current', 2, 4)
  expect(priceHint(current, [
    current, model('same', 2, 4), model('crossed', 1, 5), model('other', 1, 1, 3),
    model('partial', 1),
    model('invalid', -1, 2),
  ])).toBe('按量计价')
})

test('missing or invalid prices are unknown, not zero', () => {
  const invalid: ModelInfo[] = [
    model('none'), model('partial', undefined, 1), model('negative', -1, 2), model('nan', 1, NaN),
  ]
  for (const item of invalid) expect(priceHint(item, invalid)).toBe('价格未知')
})

test('counts calls once using the last receipt, including reported zero and only known model IDs', () => {
  const receipts: ModelReport[] = [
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
  expect(result.reports).toHaveLength(7)
  expect(result).toMatchObject({ reported: 3, models: ['z', 'a'] })
  expect(result.total).toBeCloseTo(0.3)
})

test('older callbacks without IDs remain distinct from each other and ID "0"', () => {
  const calls = [{ quotaConsumed: 1 }, { quotaConsumed: 2 }, { callId: '0', quotaConsumed: 3 }]
  expect(summarize(calls)).toMatchObject({ reports: calls, total: 6, reported: 3 })
})
