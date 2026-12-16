import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { expect, test } from 'vitest'
import type { Box, Shape } from '../../src/contracts'
import { exportPptx, openPptx } from '../../src/pptx'
import { parseXml } from '../../src/pptx/xml'
import { png } from '../photos/fixtures'
import { phrase, sampleState, shorter } from '../shared/sample'

const first = 'ppt/slides/slide1.xml'
const eighth = 'ppt/slides/slide8.xml'

async function checkParts(input: Uint8Array, output: Uint8Array, target: string, edit: (s: string) => string) {
  const before = await JSZip.loadAsync(input)
  const after = await JSZip.loadAsync(output, { checkCRC32: true })
  expect(Object.keys(after.files).sort()).toEqual(Object.keys(before.files).sort())
  for (const file of Object.values(before.files)) {
    if (file.dir) continue
    const part = after.file(file.name)!
    if (file.name === target) {
      const xml = await file.async('string')
      const expected = edit(xml)
      expect(expected).not.toBe(xml)
      expect(await part.async('string')).toBe(expected)
    } else {
      expect((await file.async('nodebuffer')).equals(await part.async('nodebuffer')), file.name).toBe(true)
    }
  }
}

test('report edits one native run and its neighbour independently, leaving the table and slide 18 intact', async () => {
  const bytes = new Uint8Array(await readFile('fixtures/external-20.pptx'))
  const project = await openPptx(bytes)
  const shape = project.deck.slides[7].shapes.find(s => s.name === 'SP_CASE_08_EDIT')
  if (shape?.kind !== 'text') throw Error('missing target')
  const runs = shape.paragraphs[0].runs
  const original = structuredClone(runs)
  expect(runs[2].text).toBe('80%')
  runs[2].style = { ...runs[2].style, fontSize: 32, color: '#006644' }
  runs[1].text = shorter
  const styled = (xml: string) => xml.replace('sz="2000" b="1"><a:solidFill><a:srgbClr val="08795D"',
    'sz="3200" b="1"><a:solidFill><a:srgbClr val="006644"')
  await checkParts(bytes, await exportPptx(project), eighth, xml => styled(xml).replace(phrase, shorter))
  runs[1].text = phrase
  const restored = await exportPptx(project)
  await checkParts(bytes, restored, eighth, styled)
  const reopened = (await openPptx(restored)).deck.slides[7].shapes.find(s => s.id === shape.id)
  expect(reopened).toMatchObject({ kind: 'text', paragraphs: [{ runs }] })
  // An independent weight change writes only b on the single native run.
  runs[2].style = { ...original[2].style, bold: false }
  await checkParts(bytes, await exportPptx(project), eighth, xml => xml.replace('sz="2000" b="1"', 'sz="2000" b="0"'))
}, 20000)

function photo(crop?: Box): Extract<Shape, { kind: 'readonly' }> {
  return { id: 'photo', kind: 'readonly', name: 'Image', editable: [], reason: '原图',
    x: 10, y: 30, w: 200, h: 200, previewDataUrl: png, previewKind: 'generated-photo', crop }
}

async function pictureFile(crop?: Box) {
  const { deck } = sampleState()
  deck.slides[0].shapes.push(photo(crop))
  return exportPptx({ deck })
}

test('native geometry patch changes only a:off/a:ext for explicit image, text and rectangle transforms', async () => {
  const bytes = await pictureFile()
  const p = await openPptx(bytes)
  const [text, bar, picture] = p.deck.slides[0].shapes
  for (const shape of [text, bar, picture]) expect(shape.editable).toEqual(expect.arrayContaining(['w', 'h']))
  Object.assign(picture, { x: 20, y: 40, w: 250, h: 250 })
  text.w = 800
  bar.h = 16
  const output = await exportPptx(p)
  await checkParts(bytes, output, first, xml => xml
    .replace('cx="10795000" cy="1143000"', 'cx="10160000" cy="1143000"')
    .replace('cx="1016000" cy="101600"', 'cx="1016000" cy="203200"')
    .replace('x="127000" y="381000"', 'x="254000" y="508000"')
    .replace('cx="2540000" cy="2540000"', 'cx="3175000" cy="3175000"'))
  expect((await openPptx(output)).deck.slides[0].shapes).toEqual([text, bar, picture])
  picture.w = 260
  await expect(exportPptx(p)).rejects.toThrow('等比')
  picture.w = 250
  bar.h = 0
  await expect(exportPptx(p)).rejects.toThrow('尺寸')
})

test('legacy read-only picture drafts export unchanged, but cannot change content or geometry', async () => {
  const bytes = await pictureFile()
  const p = await openPptx(bytes)
  const picture = p.deck.slides[0].shapes[2]
  if (picture.kind !== 'readonly') throw Error('missing image')
  delete picture.previewKind
  picture.reason = '图片只读，裁剪或特效以 PowerPoint 为准。'
  picture.editable = []
  expect(Buffer.from(bytes).equals(await exportPptx(p))).toBe(true)
  picture.x++
  await expect(exportPptx(p)).rejects.toThrow('只读')
  picture.x--
  delete picture.previewDataUrl
  await expect(exportPptx(p)).rejects.toThrow('只读')
})

test('original locks and unsupported image transforms remain binding even if editable is forged', async () => {
  const z = await JSZip.loadAsync(await pictureFile())
  const raw = await z.file(first)!.async('string')
  for (const modified of [
    raw.replace('<a:picLocks ', '<a:picLocks noMove="1" '),
    raw.replace('<a:picLocks ', '<a:picLocks noResize="1" '),
    raw.replace('<a:picLocks ', '<a:picLocks noSelect="1" '),
    raw.replace('<a:stretch>', '<a:srcRect l="10000"/><a:stretch>'),
    raw.replace('</a:blip>', '<a:grayscl/></a:blip>'),
    raw.replace('<a:blip ', '<a:blip r:link="external" '),
  ]) {
    expect(modified).not.toBe(raw)
    z.file(first, modified)
    const p = await openPptx(await z.generateAsync({ type: 'uint8array' }))
    const picture = p.deck.slides[0].shapes[2]
    expect(picture.editable).toEqual([])
    picture.editable.push('w', 'h')
    picture.w++
    picture.h++
    await expect(exportPptx(p)).rejects.toThrow('只读')
  }
  z.file(first, raw.replace('<p:cNvSpPr txBox="1"/>', '<p:cNvSpPr txBox="1"><a:spLocks noResize="1"/></p:cNvSpPr>'))
  const p = await openPptx(await z.generateAsync({ type: 'uint8array' }))
  const text = p.deck.slides[0].shapes[0]
  expect(text.editable).not.toContain('w')
  text.editable.push('w')
  text.w++
  await expect(exportPptx(p)).rejects.toThrow('只读')
})

test('crop preserves the original media, destination frame and asymmetric DrawingML source rectangle', async () => {
  const bytes = await pictureFile({ x: 0.1, y: 0.25, w: 0.5, h: 0.5 })
  const zip = await JSZip.loadAsync(bytes)
  const xml = await zip.file(first)!.async('string')
  expect(xml).toContain('<a:srcRect l="10000" r="40000" t="25000" b="25000"/>')
  expect(xml).toContain('<a:ext cx="2540000" cy="2540000"/>')
  expect(await zip.file(/^ppt\/media\/[^/]+$/)[0].async('base64')).toBe(png.split(',')[1])
  await expect(pictureFile({ x: 0.2, y: 0.5, w: 0.5, h: 0.6 })).rejects.toThrow('裁剪')
  await expect(pictureFile({ x: 0, y: 0, w: 0, h: 1 })).rejects.toThrow('裁剪')
})

test('extended shape presets, transparency and rotated strokes are native DrawingML', async () => {
  const { deck } = sampleState()
  const forms = ['triangle', 'roundRect', 'chevron', 'diamond', 'rightArrow', 'line'] as const
  deck.slides[0].shapes = forms.map(geometry => ({
    kind: 'rect', id: geometry, name: geometry, geometry, opacity: 0.65, fill: '#AABBCC', editable: [],
    x: 10, y: 30, w: 250, h: geometry === 'line' ? 4 : 100, rotation: 15,
  }))
  const z = await JSZip.loadAsync(await exportPptx({ deck }))
  const tree = parseXml(await z.file(first)!.async('string')).one('p:cSld').one('p:spTree')
  expect(tree.all('p:pic')).toHaveLength(0)
  const shapes = tree.all('p:sp').map(s => s.one('p:spPr'))
  expect(shapes.map(s => s.one('a:prstGeom').attr('prst'))).toEqual(forms)
  for (const [i, shape] of shapes.entries()) {
    const line = forms[i] === 'line'
    const color = (line ? shape.one('a:ln') : shape).one('a:solidFill').one('a:srgbClr')
    expect(color.attr('val')).toBe('AABBCC')
    expect(color.one('a:alpha').attr('val')).toBe('65000')
    expect(shape.one('a:xfrm').attr('rot')).toBe('900000')
  }
  const line = shapes.at(-1)!
  expect(line.one('a:ln').attr('w')).toBe('50800')
  expect(line.one('a:xfrm').one('a:off').attr('y')).toBe('406400')
  expect(line.one('a:xfrm').one('a:ext').attr('cy')).toBe('0')
})
