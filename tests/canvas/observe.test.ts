import { expect, test } from 'vitest'
import type { FrameProps } from '../../src/contracts'
import { observePage } from '../../src/canvas/observe'

const page: FrameProps = {
  width: 200, height: 100,
  slide: { id: 's1', background: '#FFFFFF', shapes: [
    { id: 'inside', name: '横线', kind: 'rect', geometry: 'line',
      x: 0, y: 0, w: 200, h: 2, editable: ['x'] },
    { id: 'rotated', name: '竖线', kind: 'rect', geometry: 'line',
      x: 0, y: 0, w: 200, h: 2, rotation: 90, editable: ['x'] },
    { id: 'circle', name: '圆', kind: 'ellipse',
      x: 0, y: 0, w: 100, h: 100, rotation: 45, editable: ['x'] },
  ] },
}

test('without a DOM only checks rotated bounds and does not pretend to have seen pixels', async () => {
  expect(await observePage(page)).toEqual({ issues: ['rotated：对象越界'] })
})

test('aborted page observations never produce a delayed render', async () => {
  await expect(observePage(page, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
})
