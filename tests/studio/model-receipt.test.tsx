import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { ModelReceipt } from '../../src/studio/ModelReceipt'

test('a missing route cannot hide a confirmed difference, a corrected receipt counts only once', () => {
  const requestedModel = 'openai/gpt-5.6-luna'
  const html = renderToStaticMarkup(<ModelReceipt label="本次设计" reports={[
    { callId: 'a', requestedModel, model: 'superseded', quotaConsumed: 50 },
    { callId: 'a', requestedModel, model: requestedModel + '-pro', quotaConsumed: 1 },
    { callId: 'b', requestedModel, quotaConsumed: 0 },
  ]} />)
  expect(html).toContain('2 次调用')
  expect(html).toContain('第 1 次调用首选 openai/gpt-5.6-luna，Anna 实际使用了 openai/gpt-5.6-luna-pro')
  expect(html).toContain('1 次调用未返回实际模型名')
  expect(html).toContain('首选设置未更改')
  expect(html).not.toMatch(/暂停|superseded|50 CU/)
})

test('missing and matching model names do not imply rerouting', () => {
  for (const model of [undefined, 'writer']) {
    const html = renderToStaticMarkup(<ModelReceipt label="生成记录" reports={[{ requestedModel: 'writer', model }]} />)
    expect(html).not.toContain('Anna 实际使用了')
    expect(html.includes('Anna 未返回实际模型名')).toBe(!model)
    expect(html.includes('role="status"')).toBe(!model)
  }
})
