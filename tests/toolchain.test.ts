import { test, expect } from 'vitest'
import PptxGenJS from 'pptxgenjs'
import JSZip from 'jszip'
import { readFile } from 'node:fs/promises'

test('PPTX tooling creates an editable text shape and preserves Unicode', async () => {
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE'
  const text = '门店升级 · 12/15'
  pptx.addSlide().addText(text, { x: 1, y: 1, w: 7, h: 1, fontSize: 28 })
  const bytes = await pptx.write({ outputType: 'arraybuffer' })
  const zip = await JSZip.loadAsync(bytes as ArrayBuffer, { checkCRC32: true })
  const slide = await zip.file('ppt/slides/slide1.xml')?.async('string')
  expect(slide).toContain('<p:txBody>')
  expect(slide).toContain(text)
})

test('the local model fixture is a single offline completion', async () => {
  const fixture = JSON.parse(await readFile('fixtures/replies.jsonl', 'utf8'))
  expect(fixture).toMatchObject({
    ns: 'llm', method: 'complete',
    result: { model: 'mock', content: { text: 'SLIDEPATCH_MOCK_OK' } },
  })
})
