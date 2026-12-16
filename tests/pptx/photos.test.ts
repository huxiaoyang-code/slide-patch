import JSZip from 'jszip'
import { expect, test } from 'vitest'
import type { Shape } from '../../src/contracts'
import { layout } from '../../src/layout'
import { exportPptx, openPptx } from '../../src/pptx'
import { parseXml } from '../../src/pptx/xml'
import { jpeg, png } from '../photos/fixtures'
import { phrase, samplePlan, sampleState, shorter } from '../shared/sample'

function photo(previewDataUrl?: string): Extract<Shape, { kind: 'readonly' }> {
  return {
    kind: 'readonly', id: 'photo', name: '配图 & "A"', reason: '配图只读', editable: [],
    previewKind: 'generated-photo', previewDataUrl,
    x: 80, y: 270, w: previewDataUrl === jpeg ? 240 : 160, h: 160,
  }
}

test('generated PNG and JPEG survive as native pictures next to editable text, with internal relationships only', async () => {
  const { deck } = sampleState()
  deck.slides[0].shapes.push(photo(png))
  deck.slides[1].shapes.push(photo(jpeg))
  const before = structuredClone(deck)
  const bytes = await exportPptx({ deck })
  expect(deck).toEqual(before)
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true })
  const media = zip.file(/^ppt\/media\/[^/]+$/)
  expect(media).toHaveLength(2)
  for (const part of zip.file(/\.rels$/))
    expect(await part.async('string')).not.toContain('TargetMode="External"')

  const reopened = await openPptx(bytes)
  for (const [i, url] of [png, jpeg].entries()) {
    const xml = await zip.file('ppt/slides/slide' + (i + 1) + '.xml')!.async('string')
    expect(xml.match(/<p:pic>/g)).toHaveLength(1)
    expect(xml).toContain('<a:blip r:embed="rId')
    expect(xml).not.toContain('r:link')
    expect(xml).toContain('<a:t>' + phrase + '</a:t>')
    const [body, , image] = reopened.deck.slides[i].shapes
    expect(image).toMatchObject({
      name: '配图 & "A"', x: 80, y: 270, w: photo(url).w, h: 160,
      kind: 'readonly', editable: ['x', 'y', 'w', 'h'], previewDataUrl: url,
    })
    expect(image.source).toBeDefined()
    expect(image).toHaveProperty('previewKind', 'imported-photo')
    expect(body.editable).toContain('text')
    if (body.kind !== 'text') throw Error('missing text')
    body.paragraphs[0].runs[1].text = shorter
  }
  const edited = await JSZip.loadAsync(await exportPptx(reopened))
  expect(await edited.file('ppt/slides/slide1.xml')!.async('string')).toContain(shorter)
  for (const part of media) {
    expect(await edited.file(part.name)!.async('uint8array')).toEqual(await part.async('uint8array'))
  }
})

test('never turn imported previews, generated tables, or noncanonical image URLs into new pictures', async () => {
  const { deck } = sampleState()
  const shapes = deck.slides[0].shapes
  shapes.push(photo())
  for (const shape of [
    { ...photo(png), source: {} }, { ...photo(png), previewKind: undefined },
    { ...photo(png), previewKind: 'generated-table' as const },
  ]) {
    shapes[2] = shape
    await expect(exportPptx({ deck })).rejects.toThrow('原始 PPTX')
  }
  const badChunk = Buffer.from(png.split(',')[1], 'base64')
  badChunk.writeUInt32BE(0x7fffffff, 33)
  for (const url of [
    undefined, 'https://example.org/image.jpg', 'blob:https://example.org/abc',
    'data:image/svg+xml;base64,' + btoa('<svg/>'), 'data:image/png;base64,' + btoa('<svg/>'),
    'data:image/jpeg;base64,!!!!', 'data:image/png;base64,iVBORw0KGgo=',
    png.replace('png', 'jpeg'), jpeg.replace('jpeg', 'png'), png + '\n', jpeg.slice(0, -4),
    png + '#fragment', png + ',https://example.org', 'data:image/png;base64,' + badChunk.toString('base64'),
    'data:image/png;base64,' + 'A'.repeat(1_500_000),
  ]) {
    shapes[2] = photo(url)
    await expect(exportPptx({ deck })).rejects.toThrow('配图无效')
  }
})

test('native photos match the layout rectangle and aspect ratio across the six page types', async () => {
  const plan = samplePlan()
  for (const page of plan.pages) page.photo = { dataUrl: jpeg, width: 3, height: 2 }
  const deck = layout(plan, 'dark')
  const reopened = await openPptx(await exportPptx({ deck }))
  for (const [i, slide] of reopened.deck.slides.entries()) {
    const expected = deck.slides[i].shapes.find(shape => shape.kind === 'readonly')!
    const photo = slide.shapes.find(shape => shape.kind === 'readonly')!
    expect(photo).toMatchObject({ previewDataUrl: jpeg })
    for (const key of ['x', 'y', 'w', 'h'] as const) expect(photo[key]).toBeCloseTo(expected[key], 4)
    expect(photo.w / photo.h).toBeCloseTo(1.5, 4)
  }
})

test('source credits are escaped plain notes on the matching page and never external relationships', async () => {
  const { deck } = sampleState()
  deck.slides[1].shapes.push(photo(jpeg))
  deck.photoSources = [
    { page: 2, title: 'A&B <图>\x00', url: 'https://site.example/photos?id=1&lang=zh', license: 'CC BY 4.0' },
    ...['javascript:alert(1)', 'https://user:pass@example.org/', 'https://example.org/?X-Amz-Signature=test']
      .map(url => ({ page: 2, url, title: 'unsafe' })),
  ]
  const zip = await JSZip.loadAsync(await exportPptx({ deck }))
  const notes = await zip.file('ppt/notesSlides/notesSlide2.xml')!.async('string')
  expect(parseXml(notes).name).toBe('p:notes')
  expect(notes).toContain('A&amp;B &lt;图&gt;')
  expect(notes).toContain('https://site.example/photos?id=1&amp;lang=zh')
  expect(notes).toContain('CC BY 4.0')
  expect(notes).not.toMatch(/unsafe|user:pass|Signature|javascript:/)
  for (const path of ['ppt/notesSlides/notesSlide1.xml', 'ppt/slides/slide2.xml'])
    expect(await zip.file(path)!.async('string')).not.toContain('site.example')
  for (const part of zip.file(/\.rels$/))
    expect(await part.async('string')).not.toMatch(/site\.example|TargetMode="External"/)
})
