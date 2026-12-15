import JSZip from 'jszip'
import { expect, test } from 'vitest'
import { generatePptx } from '../../src/pptx/generate'
import { sampleState } from '../shared/sample'

test('new slides contain native editable shapes, exact dimensions and styled text', async () => {
  const { deck } = sampleState()
  deck.title = 'A & B <2026>'
  const slide = deck.slides[0]
  slide.background = '#202933'
  const text = slide.shapes[0]
  if (text.kind !== 'text') throw Error('Expected sample text')
  text.name = '标题 "A&B"'
  text.padding = [1, 2, 3, 4]
  text.vertical = 'middle'
  text.font.fontFamily = '字形 & "A"'
  slide.shapes.push({ ...slide.shapes[1], kind: 'ellipse', rotation: 15, name: '圆', id: 'circle' })
  const before = structuredClone(deck)
  const zip = await JSZip.loadAsync(await generatePptx(deck), { checkCRC32: true })
  expect(deck).toEqual(before)
  expect(await zip.file('docProps/core.xml')!.async('string')).toContain('A &amp; B &lt;2026&gt;')
  expect(await zip.file('ppt/presentation.xml')!.async('string'))
    .toContain('<p:sldSz cx="12192000" cy="6858000"')
  const xml = await zip.file('ppt/slides/slide1.xml')!.async('string')
  expect(xml).toContain('<a:srgbClr val="202933"')
  expect(xml).not.toContain('<p:pic>')
  expect(xml.match(/<p:sp>/g)).toHaveLength(3)
  expect(xml).toContain('name="标题 &quot;A&amp;B&quot;"')
  expect(xml).toContain('<p:cNvSpPr txBox="1"/>')
  expect(xml).toContain('<a:off x="558800" y="1905000"/><a:ext cx="10795000" cy="1143000"/>')
  expect(xml).toContain('lIns="50800" tIns="12700" rIns="25400" bIns="38100"')
  expect(xml).toContain('anchor="ctr"')
  expect(xml).toContain('typeface="字形 &amp; &quot;A&quot;"')
  expect(xml).toContain('<a:xfrm rot="900000">')
  expect(xml).toContain('<a:prstGeom prst="ellipse"')
  expect(xml.match(/<a:prstGeom prst="rect"/g)).toHaveLength(2)
  expect(xml.match(/<a:pPr\b/g)).toHaveLength(1)
  const runs = xml.match(/<a:r>.*?<\/a:r>/g)!
  expect(runs).toHaveLength(4)
  expect(runs[2]).toContain('sz="2200" b="1"')
  expect(runs[2]).toContain('<a:srgbClr val="008850"')
  expect(runs[2]).toContain('<a:t>80%</a:t>')
  expect(runs[3]).not.toContain('b="1"')
  expect(await zip.file('ppt/slides/slide2.xml')!.async('string')).toContain('80%')
})

test('paragraph boundaries, run overrides, whitespace, emoji and blank lines survive', async () => {
  const { deck } = sampleState()
  const text = deck.slides[0].shapes[0]
  if (text.kind !== 'text') throw Error('Expected sample text')
  text.font.bold = true
  text.align = 'right'
  text.paragraphs = [
    { runs: [{ text: '  <A> & 🦄 ' }, { text: 'B ', style: { bold: false, fontSize: 12.5 } }] },
    { runs: [] },
    { runs: [{ text: '最后一行\n' }], align: 'center' },
  ]
  const zip = await JSZip.loadAsync(await generatePptx(deck))
  const xml = await zip.file('ppt/slides/slide1.xml')!.async('string')
  const paragraphs = xml.match(/<a:p>.*?<\/a:p>/g)!
  expect(paragraphs).toHaveLength(4)
  expect(paragraphs[0].match(/<a:pPr\b/g)).toHaveLength(1)
  expect(paragraphs[0]).toContain('algn="r"')
  expect(paragraphs[0]).toContain('<a:t>  &lt;A&gt; &amp; 🦄 </a:t>')
  expect(paragraphs[0]).toContain('<a:t>B </a:t>')
  expect(paragraphs[0].split('<a:r>')[2]).toContain('sz="1250"')
  expect(paragraphs[0].split('<a:r>')[2]).not.toContain('b="1"')
  expect(paragraphs[1]).not.toContain('<a:t>')
  expect(paragraphs[2]).toContain('algn="ctr"')
  expect(paragraphs[3]).not.toContain('<a:t>')
})

test('source data without its original, illegal XML and invalid colors fail explicitly', async () => {
  const { deck } = sampleState()
  const text = deck.slides[0].shapes[0]
  text.source = { id: 1 }
  await expect(generatePptx(deck)).rejects.toThrow('原始 PPTX')
  delete text.source
  text.name = '\u0000'
  await expect(generatePptx(deck)).rejects.toThrow('无效字符')
  text.name = '正文'
  text.fill = '#aa'
  await expect(generatePptx(deck)).rejects.toThrow('颜色')
})
