import type { Align, Font, Paragraph, Shape } from '../contracts'
import type { Template } from './parts'
import type { Xml } from './xml'

type Layers = (Xml | undefined)[]
type Palette = Map<string, string>
type Text = Extract<Shape, { kind: 'text' }>
const first = (layers: Layers, key: string) => layers.find(n => n?.attr(key) !== undefined)?.attr(key)
const rgb = (s?: string) => s && /^[0-9a-f]{6}$/i.test(s) ? '#' + s.toUpperCase() : undefined
export const enabled = (value?: string) => value === '1' || value === 'true' || value === 'on'

export function palette(slide: Xml, { master, theme, layout }: Template) {
  const colors: Palette = new Map([['lt1', '#FFFFFF'], ['dk1', '#000000']])
  const scheme = theme?.child('a:themeElements')?.child('a:clrScheme')
  for (const item of scheme?.children ?? []) {
    const value = color(item, colors)
    if (value) colors.set(item.name.slice(2), value)
  }
  const map = [slide, layout].map(node => node?.child('p:clrMapOvr')?.child('a:overrideClrMapping'))
    .find(Boolean) ?? master?.child('p:clrMap')
  for (const [name, fallback] of Object.entries({ bg1: 'lt1', bg2: 'lt2', tx1: 'dk1', tx2: 'dk2' })) {
    const entry = colors.get(map?.attr(name) ?? fallback)
    if (entry) colors.set(name, entry)
  }
  return colors
}

export function color(node: Xml | undefined, colors: Palette) {
  return rgb(node?.child('a:srgbClr')?.attr('val')) ?? rgb(node?.child('a:sysClr')?.attr('lastClr'))
    ?? colors.get(node?.child('a:schemeClr')?.attr('val') ?? '')
}

export function canSetColor(node?: Xml) {
  const fills = node?.children.filter(c => /^a:(?:solid|no|grad|grp|patt|blip)Fill$/.test(c.name)) ?? []
  if (!fills.length) return true
  if (fills.length > 1) return false
  if (fills[0].name === 'a:noFill') return true
  const value = fills[0].children[0]
  return fills[0].name === 'a:solidFill' && fills[0].children.length === 1
    && ['a:srgbClr', 'a:schemeClr', 'a:sysClr'].includes(value.name) && !value.children.length
}

function placeholder(node?: Xml) {
  return node?.child('p:nvSpPr')?.child('p:nvPr')?.child('p:ph')
}
function boxes(node?: Xml) {
  return node?.child('p:cSld')?.child('p:spTree')?.all('p:sp') ?? []
}

// Ordinary PowerPoint titles often have neither geometry nor a font on the
// slide. Follow the placeholder chain for preview, never edit the templates.
export function inherited(shape: Xml, template: Template) {
  const ph = placeholder(shape)
  const layout = ph && boxes(template.layout).find(node => {
    const other = placeholder(node)
    return other && (other.attr('idx') ?? '0') === (ph.attr('idx') ?? '0')
  })
  const type = ph?.attr('type') ?? placeholder(layout)?.attr('type') ?? 'obj'
  const title = type === 'title' || type === 'ctrTitle'
  const role = title ? 'title' : ['obj', 'subTitle'].includes(type) ? 'body' : type
  const master = ph && boxes(template.master).find(node => placeholder(node)?.attr('type') === role)
  const style = ph && (title || role === 'body') ? 'p:' + role + 'Style' : 'p:otherStyle'
  const defaults = template.master?.child('p:txStyles')?.child(style)
  const layers = [shape, layout, master]
  return { layers, defaults, title, template }
}

function font(layers: Layers, colors: Palette, theme?: Xml): Font {
  const size = Number(first(layers, 'sz')) / 100
  const ink = layers.map(item => color(item?.name === 'a:fontRef' ? item : item?.child('a:solidFill'), colors)).find(Boolean)
  let family: string | undefined
  for (const item of layers) {
    family = item?.child('a:ea')?.attr('typeface') || item?.child('a:latin')?.attr('typeface')
    if (family) break
  }
  if (family?.startsWith('+')) {
    const scheme = theme?.child('a:themeElements')?.child('a:fontScheme')
    const faces = scheme?.child(family.startsWith('+mj') ? 'a:majorFont' : 'a:minorFont')
    family = (family.endsWith('-ea') && faces?.all('a:font').find(f => f.attr('script') === 'Hans')?.attr('typeface'))
      || faces?.child('a:latin')?.attr('typeface')
  }
  return {
    fontSize: size > 0 && size <= 4000 ? size : 18, color: ink ?? colors.get('tx1') ?? '#000000',
    bold: enabled(first(layers, 'b')), ...(family && { fontFamily: family }),
  }
}

export function readText(body: Xml, cascade: ReturnType<typeof inherited>, colors: Palette) {
  const { layers, defaults, template, title } = cascade
  const bodies = layers.map(s => s?.child('p:txBody'))
  const attrs = bodies.map(s => s?.child('a:bodyPr'))
  const anchor = first(attrs, 'anchor')
  const vertical = anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top'
  const margin = (name: string, fallback: number) => Number(first(attrs, name) ?? fallback) / 12700
  const padding: Text['padding'] = [margin('tIns', 45720), margin('rIns', 91440), margin('bIns', 45720), margin('lIns', 91440)]
  let base: Font | undefined
  let align: Align | undefined
  let simpleColor = true
  let simpleAlign = true
  const ref = layers[0]?.child('p:style')?.child('a:fontRef')
  const paragraphs: Paragraph[] = body.all('a:p').map(p => {
    const properties = p.child('a:pPr')
    const level = 'a:lvl' + (Number(properties?.attr('lvl') ?? 0) + 1) + 'pPr'
    const styles = [properties, ...bodies.map(b => b?.child('a:lstStyle')?.child(level)),
      defaults?.child(level), template.defaults?.child(level), template.defaults?.child('a:defPPr')]
    const horizontal = first(styles, 'algn') ?? (title ? 'ctr' : 'l')
    simpleAlign &&= ['l', 'r', 'ctr'].includes(horizontal)
    const alignment: Align = horizontal === 'ctr' ? 'center' : horizontal === 'r' ? 'right' : 'left'
    align ??= alignment
    const defs = styles.map(s => s?.child('a:defRPr'))
    const runs = p.all('a:r').map(run => {
      const rPr = run.child('a:rPr')
      simpleColor &&= canSetColor(rPr)
      const effective = font([rPr, defs[0], defs[1], ref, ...defs.slice(2)], colors, template.theme)
      base ??= effective
      const style: Partial<Font> = {}
      if (effective.bold !== base.bold) style.bold = effective.bold
      if (effective.fontSize !== base.fontSize) style.fontSize = effective.fontSize
      if (effective.color !== base.color) style.color = effective.color
      if (effective.fontFamily && effective.fontFamily !== base.fontFamily) style.fontFamily = effective.fontFamily
      return { text: run.one('a:t').text, ...(Object.keys(style).length && { style }) }
    })
    return { runs, ...(alignment !== align && { align: alignment }) }
  })
  const text: Pick<Text, 'font' | 'paragraphs' | 'vertical' | 'align' | 'padding'> = {
    paragraphs, font: base ?? font([], colors), align: align ?? 'left', vertical, padding,
  }
  return { text, simpleColor, simpleAlign }
}
