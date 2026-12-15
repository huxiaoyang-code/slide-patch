import { expect, test } from 'vitest'
import { drawingNS, parseXml } from '../../src/pptx/xml'
import { tablePreview } from '../../src/pptx/table'

const cell = (content: string) =>
  `<a:tc><a:txBody><a:p><a:r><a:t>${content}</a:t></a:r></a:p></a:txBody></a:tc>`
const table = `<a:tbl xmlns:a="${drawingNS}">
  <a:tblPr firstRow="1" bandRow="1"/>
  <a:tblGrid><a:gridCol w="2540000"/><a:gridCol w="1270000"/></a:tblGrid>
  <a:tr h="635000">${cell('完成门店')}${cell('完成率')}</a:tr>
  <a:tr h="635000">${cell('12')}${cell('80%')}</a:tr>
</a:tbl>`

function preview(xml: string) {
  const url = tablePreview(parseXml(xml))
  expect(url).toMatch(/^data:image\/svg\+xml;base64,/)
  return Buffer.from(url!.split(',')[1], 'base64').toString()
}

test('table preview keeps the grid proportions and Unicode values', () => {
  const svg = parseXml(preview(table))
  expect(svg.attr('viewBox')).toBe('0 0 300 100')
  expect(svg.children.filter(c => c.tag === 'text').map(c => c.text))
    .toEqual(['完成门店', '完成率', '12', '80%'])
  expect(svg.children[0].attr('width')).toBe('200')
  expect(svg.children[2].attr('width')).toBe('100')
})

test('preview emits only its own drawing elements and escapes imported text', () => {
  const svg = preview(table.replace('完成率', '&lt;script&gt;&amp;😀')
    .replace('<a:r>', '<a:r><a:rPr><a:hlinkClick id="untrusted"/></a:rPr>'))
  expect(svg).toContain('&lt;script&gt;&amp;😀')
  expect(svg).not.toContain('untrusted')
  expect(parseXml(svg).children.every(c => ['text', 'rect'].includes(c.tag))).toBe(true)
})

test.each([
  table.replace('<a:tc>', '<a:tc gridSpan="2">'),
  table.replace('2540000', 'Infinity'),
  table.replace('2540000', '-5'),
  table.replace('2540000', '1000000000'),
  table.replace('完成率', '字'.repeat(129)),
  table.replace(cell('80%'), ''),
  table.replace('<a:p>', '<a:p><a:fld/>'),
])('unsupported tables omit the preview without failing the slide', xml => {
  expect(tablePreview(parseXml(xml))).toBeUndefined()
})
