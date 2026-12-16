import { expect, test } from 'vitest'
import type { Slide } from '../../src/contracts'
import { photoEditHint } from '../../src/studio/photoEditHint'

const page: Slide = { id: 's2', background: '#FFFFFF', shapes: [] }
const hint = (text: string) => photoEditHint(text, page, 2, [])

test('a missing-photo question reports only the current page and never invents a failed search', () => {
  const question = '这里为什么没有配图？'
  expect(hint(question)).toContain('没有记录具体原因')
  const records = ['第 12 页配图失败，已停止后续联网配图。', '第 2 页未完成配图。原图无效。']
  const answer = photoEditHint(question, page, 2, records)
  expect(answer).toContain('原图无效')
  expect(answer).not.toContain('第 12 页')
  expect(photoEditHint(question, { ...page, shapes: [{
    kind: 'readonly', id: 'photo', name: '古图', reason: '', x: 0, y: 0, w: 100, h: 50,
    previewKind: 'imported-photo', editable: ['x', 'y'],
  }] }, 2, records)).toContain('本页已有图片')
})

test('explicit requests for a new photo get immediate local guidance', () => {
  for (const text of ['为什么没图片', '补一张地图', '给选中的文字加张图片', '新增西湖照片',
    '给这段配图', '搜图', '帮我找一张西湖的风景图', '请在这里配图', '插入照片到右侧', 'Add a photo']) {
    expect(hint(text), text).toContain('本次未调用 AI')
  }
})

test('does not block copy edits, diagram work, negation, or adjustments to an existing picture', () => {
  for (const text of ['放大配图', '调大右侧图片，标题别动', '给图加边框', '不要搜图，只调整位置',
    '图放大，带我找到两道堤，标题别动', '请勿加图片', '无需配图', '给图片加一条说明',
    '把标题改成“这里为什么没有配图？”', '改成请插入一张照片', '把配图说明改短',
    '增加一个图标', '加一个圆形', '添加流程图', '加一张柱状图', '标题居中，文字再短些',
    'Do not add a photo', 'Add a caption under the photo']) {
    expect(hint(text), text).toBeUndefined()
  }
})
