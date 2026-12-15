import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { expect, test } from 'vitest'
import JSZip from 'jszip'
import { exportPptx, openPptx } from '../../src/pptx'
import { phrase, prefix, shorter } from '../shared/sample'

// Independent synthetic oracle input. No private files or machine paths in CI.
const fixture = process.env.SLIDEPATCH_FIXTURE || 'fixtures/external-20.pptx'
test('20 页外部样稿仅第 8 页第 2 个 run 改变', async () => {
  const bytes = new Uint8Array(await readFile(fixture))
  const project = await openPptx(bytes)
  expect(project.deck.slides).toHaveLength(20)
  expect(project.deck.slides.every(slide => slide.shapes.length === 20)).toBe(true)
  const deck = JSON.parse(JSON.stringify(project.deck)) as typeof project.deck
  const target = deck.slides[7].shapes.find(s => s.name === 'SP_CASE_08_EDIT')
  if (target?.kind !== 'text') throw Error('未找到指定文字')
  const { runs } = target.paragraphs[0]
  expect(runs.map(run => run.text)).toEqual([prefix, phrase, '80%', '。'])
  expect(runs[2].style).toMatchObject({ color: '#08795D', bold: true })
  expect(deck.slides[7].shapes.find(s => s.name === 'SP_CASE_08_TABLE'))
    .toMatchObject({ kind: 'readonly', editable: [], previewDataUrl: expect.stringMatching(/^data:image\//) })
  runs[1].text = shorter
  const output = await exportPptx({ deck, original: project.original })
  expect(project.original).toEqual(bytes)
  const before = await JSZip.loadAsync(bytes)
  const after = await JSZip.loadAsync(output, { checkCRC32: true })
  expect(Object.keys(after.files).sort()).toEqual(Object.keys(before.files).sort())
  for (const [name, part] of Object.entries(before.files)) {
    if (name === 'ppt/slides/slide8.xml') {
      const xml = await part.async('string')
      expect(await after.file(name)!.async('string')).toBe(xml.replace(phrase, shorter))
    } else {
      const original = await part.async('nodebuffer')
      expect(original.equals(await after.file(name)!.async('nodebuffer')), name).toBe(true)
    }
  }
  const reopened = await openPptx(output)
  expect(reopened.deck).toEqual(deck)
  await mkdir('tmp', { recursive: true })
  await writeFile('tmp/exported.pptx', output)
}, 30000)
