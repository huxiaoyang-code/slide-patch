import JSZip from 'jszip'
import { expect, test } from 'vitest'
import type { Project } from '../../src/contracts'
import { exportPptx, openPptx } from '../../src/pptx'
import { phrase, prefix, sampleState, shorter } from '../shared/sample'

const slide = 'ppt/slides/slide1.xml'
const second = 'ppt/slides/slide2.xml'
const pres = 'ppt/presentation.xml'
const rels = 'ppt/slides/_rels/slide1.xml.rels'
const master = 'ppt/slideMasters/slideMaster1.xml'
const layout = 'ppt/slideLayouts/slideLayout1.xml'

async function template() {
  const { deck } = sampleState()
  return JSZip.loadAsync(await exportPptx({ deck }))
}
function xml(zip: JSZip, name = slide) { return zip.file(name)!.async('string') }
const dump = (zip: JSZip) => zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
async function change(zip: JSZip, path: string, edit: (s: string) => string) {
  const raw = await xml(zip, path)
  const updated = edit(raw)
  expect(updated).not.toBe(raw)
  zip.file(path, updated)
}
function box(p: Project, page = 0) {
  const shape = p.deck.slides[page].shapes[0]
  if (shape.kind !== 'text') throw Error('missing text')
  return shape
}

test('native deck round trip preserves layout units, multiple paragraphs and mixed styles', async () => {
  const { deck } = sampleState()
  const target = box({ deck })
  target.font.fontFamily = 'Microsoft YaHei'
  target.padding = [6, 7, 8, 9]
  target.vertical = 'middle'
  target.paragraphs.push({ runs: [{ text: ' A&B <甲> 🙌 ' }], align: 'right' })
  deck.slides[0].background = '#004488'
  const project = await openPptx(await exportPptx({ deck }))
  expect(project.deck).toMatchObject({ title: deck.title, width: 960, height: 540 })
  expect(project.deck.slides[0].background).toBe('#004488')
  expect(box(project)).toMatchObject({
    x: target.x, y: target.y, w: target.w, h: target.h, font: target.font,
    paragraphs: target.paragraphs, padding: target.padding, vertical: 'middle',
  })
  expect(project.deck.slides[0].shapes[1]).toMatchObject({ kind: 'rect', fill: '#008850', w: 80, h: 8 })
})

test('no-op and undo return byte-identical copies, independent of the input buffer', async () => {
  const bytes = await dump(await template())
  const snapshot = Buffer.from(bytes)
  const p = await openPptx(bytes)
  bytes.fill(0)
  const run = box(p).paragraphs[0].runs[1]
  run.text = shorter
  await exportPptx(p)
  run.text = phrase
  const out = await exportPptx(p)
  expect(snapshot.equals(out)).toBe(true)
  out.fill(0)
  expect(snapshot.equals(p.original!)).toBe(true)
})

test('relationship order, custom prefixes, repeated text, literal whitespace and opaque parts', async () => {
  const zip = await template()
  await change(zip, pres, s => s.replace(/(<p:sldId [^>]+\/>)(<p:sldId [^>]+\/>)/, '$2$1'))
  await change(zip, second, s => '\uFEFF' + s.replaceAll('a:', 'draw:').replace('xmlns:a=', 'xmlns:draw=')
    .replace('</p:sld>', '<p:timing><p:tnLst/></p:timing><!-- untouched --></p:sld>'))
  zip.file('custom/data.bin', Uint8Array.of(0, 255, 120, 88))
  const p = await openPptx(await dump(zip))
  expect(p.deck.slides[0].id).toBe(second)
  expect(box(p).paragraphs[0].runs[1].text).toBe(phrase)
  const updated = ' 绩效 < 5% & 🧩 > '
  box(p).paragraphs[0].runs[1].text = updated
  const bytes = await exportPptx(p)
  const out = await JSZip.loadAsync(bytes, { checkCRC32: true })
  const raw = (z: JSZip) => z.file(second)!.async('nodebuffer').then(b => b.toString())
  expect(await raw(out)).toBe((await raw(zip)).replace(phrase, ' 绩效 &lt; 5% &amp; 🧩 &gt; '))
  expect(await xml(out)).toBe(await xml(zip))
  expect(await out.file('custom/data.bin')!.async('uint8array')).toEqual(Uint8Array.of(0, 255, 120, 88))
  expect(box(await openPptx(bytes)).paragraphs[0].runs[1].text).toBe(updated)
})

test('color-only changes preserve text, geometry, other styles and other slides', async () => {
  const zip = await template()
  const project = await openPptx(await dump(zip))
  box(project).font.color = '#406591'
  const output = await JSZip.loadAsync(await exportPptx(project))
  expect(await xml(output)).toBe((await xml(zip)).replaceAll('val="121212"', 'val="406591"'))
  expect(await xml(output, second)).toBe(await xml(zip, second))
  box(project).font.color = '#121212'
  project.deck.slides[0].shapes[1].fill = '#332211'
  const barOnly = await JSZip.loadAsync(await exportPptx(project))
  const source = await xml(zip)
  const bar = source.lastIndexOf('val="008850"')
  expect(await xml(barOnly)).toBe(source.slice(0, bar) + source.slice(bar).replace('008850', '332211'))
})

test('missing and empty properties accept style, alignment and position without rebuilding runs', async () => {
  const zip = await template()
  await change(zip, slide, s => s.replace(/<a:pPr .*?<\/a:pPr>/, '')
    .replace(/<a:rPr .*?<\/a:rPr>/, '').replace(/<a:rPr .*?<\/a:rPr>/, '<a:rPr/>'))
  const p = await openPptx(await dump(zip))
  const shape = box(p)
  shape.x = 79
  shape.y = 52.5
  shape.font.bold = true
  shape.font.fontSize = 28.25
  shape.font.color = '#667788'
  shape.align = 'center'
  const out = await exportPptx(p)
  const result = box(await openPptx(out))
  expect(result).toMatchObject({ x: 79, y: 52.5, align: 'center', font: { bold: true, color: '#667788', fontSize: 28.25 } })
  expect(result.paragraphs[0].runs.map(run => run.text)).toEqual([prefix, phrase, '80%', '。'])
  expect(await xml(await JSZip.loadAsync(out))).toContain('<a:p><a:pPr algn="ctr"/><a:r><a:rPr')
})

test('mixed-format flattening, wrong identity, unsupported edits and loss of original are refused', async () => {
  const bytes = await dump(await template())
  const p = await openPptx(bytes)
  const shape = box(p)
  const previous = shape.paragraphs
  shape.paragraphs = [{ runs: [{ text: shorter + '80%' }] }]
  await expect(exportPptx(p)).rejects.toThrow('混合格式')
  shape.paragraphs = previous
  shape.paragraphs[0].runs[1].text = '跨\n段'
  await expect(exportPptx(p)).rejects.toThrow('跨段')
  shape.paragraphs[0].runs[1].text = phrase
  shape.source!.part = second
  await expect(exportPptx(p)).rejects.toThrow('对应')
  shape.source!.part = slide
  shape.rotation = 10
  await expect(exportPptx(p)).rejects.toThrow('对应')
  await expect(exportPptx({ deck: p.deck })).rejects.toThrow('原始 PPTX')
  expect(Buffer.from(bytes).equals(p.original!)).toBe(true)
})

test('placeholder positions and title style come from layout and master, which stay unchanged', async () => {
  const zip = await template()
  const ph = '<p:nvPr><p:ph type="title"/></p:nvPr>'
  await change(zip, slide, s => s.replace('<p:nvPr></p:nvPr>', ph)
    .replace(/<a:xfrm><a:off x="558800".*?<\/a:xfrm>/, '')
    .replace(/<a:pPr .*?<\/a:pPr>/, '').replace(/<a:rPr .*?<\/a:rPr>/g, ''))
  await change(zip, layout, s => s.replace('</p:spTree>', '<p:sp><p:nvSpPr>' + ph + '</p:nvSpPr>' +
    '<p:spPr><a:xfrm><a:off x="254000" y="127000"/><a:ext cx="2540000" cy="508000"/></a:xfrm></p:spPr></p:sp></p:spTree>'))
  const project = await openPptx(await dump(zip))
  const title = box(project)
  expect(title).toMatchObject({ x: 20, y: 10, w: 200, h: 40, font: { fontSize: 44 }, align: 'center' })
  expect(title.editable).not.toContain('x')
  title.paragraphs[0].runs[0].text = '标题'
  const out = await JSZip.loadAsync(await exportPptx(project))
  for (const path of [layout, master]) expect(await xml(out, path)).toBe(await xml(zip, path))
  title.editable.push('x')
  title.x++
  await expect(exportPptx(project)).rejects.toThrow('只读')
})

test('special text has no text grant and JSON drafts with missing font overrides still export', async () => {
  const zip = await template()
  await change(zip, slide, s => s.replace(phrase, '<![CDATA[' + phrase + ']]>')
    .replace('</a:rPr>', '<a:latin typeface="Arial"/></a:rPr>'))
  for (const path of [master, pres])
    await change(zip, path, s => s.replace(/<a:(latin|ea) [^>]+\/>/g, ''))
  const bytes = await dump(zip)
  const p = await openPptx(bytes)
  expect(box(p).editable).not.toContain('text')
  p.deck = JSON.parse(JSON.stringify(p.deck))
  expect(Buffer.from(bytes).equals(await exportPptx(p))).toBe(true)
  box(p).paragraphs[0].runs[1].text = shorter
  await expect(exportPptx(p)).rejects.toThrow('只读')
})

test('embedded raster preview is local, external images remain inert, both preserved', async () => {
  const zip = await template()
  const pic = (id: number) => '<p:pic><p:nvPicPr><p:cNvPr id="' + id + '" name="photo"/></p:nvPicPr>' +
    '<p:blipFill><a:blip r:embed="img' + id + '"/></p:blipFill>' +
    '<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="254000" cy="254000"/></a:xfrm></p:spPr></p:pic>'
  await change(zip, slide, s => s.replace('</p:spTree>', pic(5) + pic(6) + '</p:spTree>'))
  const image = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image'
  await change(zip, rels, s => s.replace('</Relationships>',
    '<Relationship Id="img5" Type="' + image + '" Target="../media/photo.png"/>' +
    '<Relationship Id="img6" Type="' + image + '" Target="https://example.invalid/never.png" TargetMode="External"/></Relationships>'))
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  zip.file('ppt/media/photo.png', png, { base64: true })
  const p = await openPptx(await dump(zip))
  const [local, remote] = p.deck.slides[0].shapes.slice(-2)
  expect(local).toMatchObject({ kind: 'readonly', editable: [], previewDataUrl: 'data:image/png;base64,' + png })
  expect(remote).toMatchObject({ kind: 'readonly', editable: [] })
  expect(remote).not.toHaveProperty('previewDataUrl')
  box(p).paragraphs[0].runs[1].text = shorter
  const out = await JSZip.loadAsync(await exportPptx(p))
  expect(await xml(out, rels)).toBe(await xml(zip, rels))
  expect(await out.file('ppt/media/photo.png')!.async('base64')).toBe(png)
})

test('duplicate identifiers and unavailable color transforms cannot be promoted to editable', async () => {
  const zip = await template()
  await change(zip, slide, s => s.replace('id="3" name=', 'id="2" name='))
  const p = await openPptx(await dump(zip))
  const [a, b] = p.deck.slides[0].shapes
  expect(a.id).not.toBe(b.id)
  expect(a.editable).toEqual([])
  expect(b.editable).toEqual([])
  a.editable.push('x')
  a.x++
  await expect(exportPptx(p)).rejects.toThrow('只读')
  await change(zip, second, s => s.replace('<a:srgbClr val="121212"/>',
    '<a:schemeClr val="accent1"><a:tint val="50000"/></a:schemeClr>'))
  expect(box(await openPptx(await dump(zip)), 1).editable).not.toContain('color')
})

test('bad relationships, missing parts, macros and invalid XML have actionable errors', async () => {
  const zip = await template()
  const orig = await xml(zip)
  for (const corrupt of ['<!DOCTYPE s [<!ENTITY v "test">]>' + orig, orig.replace('</a:t>', '</p:t>'),
    orig.replace(phrase, '&unknown;')]) {
    zip.file(slide, corrupt)
    await expect(openPptx(await dump(zip))).rejects.toThrow('XML')
  }
  zip.remove(slide)
  await expect(openPptx(await dump(zip))).rejects.toThrow('缺少部件')
  zip.file(slide, orig).file('ppt/vbaProject.bin', 'dummy')
  await expect(openPptx(await dump(zip))).rejects.toThrow('无宏')
  zip.remove('ppt/vbaProject.bin')
  await change(zip, pres, s => s.replace('r:id="rId2"', 'r:id="missing"'))
  await expect(openPptx(await dump(zip))).rejects.toThrow('引用')
})

test('identical neighboring runs can coalesce while other native styles remain attached', async () => {
  const zip = await template()
  const p = await openPptx(await dump(zip))
  const runs = box(p).paragraphs[0].runs
  runs.splice(0, 2, { text: prefix + shorter })
  const output = await JSZip.loadAsync(await exportPptx(p))
  expect(await xml(output)).toBe((await xml(zip)).replace(prefix, prefix + shorter).replace(phrase, ''))
})

test('an apparent match in the preview cannot silently discard italic or link boundaries', async () => {
  const zip = await template()
  await change(zip, slide, s => s.replace('<a:rPr ', '<a:rPr i="1" ')
    .replace('</a:rPr>', '<a:hlinkClick r:id="rIdUserLink"/></a:rPr>'))
  const project = await openPptx(await dump(zip))
  const runs = box(project).paragraphs[0].runs
  runs[0].text = prefix + shorter
  runs[1].text = ''
  await expect(exportPptx(project)).rejects.toThrow('混合格式')
  runs[0].text = prefix
  runs[1].text = shorter
  const out = await JSZip.loadAsync(await exportPptx(project))
  expect(await xml(out)).toBe((await xml(zip)).replace(phrase, shorter))
})

test('shape theme color beats the master default, an explicit color still wins', async () => {
  const zip = await template()
  await change(zip, slide, s => s.replace('<p:txBody>',
    '<p:style><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></p:style><p:txBody>')
    .replace('<a:solidFill><a:srgbClr val="121212"/></a:solidFill>', ''))
  const shape = box(await openPptx(await dump(zip)))
  expect(shape.font.color).toBe('#FFFFFF')
  expect(shape.paragraphs[0].runs[1].style?.color).toBe('#121212')
})
