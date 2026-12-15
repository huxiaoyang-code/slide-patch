import { escapeText, type Xml } from './xml'

// Draw only a simple, read-only grid. No imported markup, links or style
// strings are interpolated into this image. The original table stays in PPTX.
export function tablePreview(table: Xml): string | undefined {
  const rows = table.all('a:tr')
  const columns = table.child('a:tblGrid')?.all('a:gridCol') ?? []
  if (!rows.length || !columns.length || rows.length * columns.length > 256) return

  const widths = columns.map(col => Number(col.attr('w')) / 12700)
  const heights = rows.map(row => Number(row.attr('h')) / 12700)
  if ([...widths, ...heights].some(n => !Number.isFinite(n) || n < 1)) return
  const width = widths.reduce((a, b) => a + b)
  const height = heights.reduce((a, b) => a + b)
  if (width > 4096 || height > 4096) return

  const props = table.child('a:tblPr')
  const header = ['1', 'true'].includes(props?.attr('firstRow') ?? '')
  const band = ['1', 'true'].includes(props?.attr('bandRow') ?? '')
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"`,
    ' font-family="Calibri, Microsoft YaHei, sans-serif">',
  ]
  let y = 0
  for (const [i, row] of rows.entries()) {
    const cells = row.all('a:tc')
    if (cells.length !== columns.length) return
    const h = heights[i]
    const first = header && !i
    const fill = first ? '#4F81BD' : band && i % 2 ? '#DCE6F1' : '#F0F4F9'
    let x = 0
    for (const [j, cell] of cells.entries()) {
      if (['hMerge', 'vMerge', 'gridSpan', 'rowSpan'].some(k => cell.attr(k) !== undefined)) return
      const paragraphs = cell.child('a:txBody')?.all('a:p')
      if (paragraphs?.length !== 1) return
      const p = paragraphs[0]
      if (p.children.some(c => !['a:pPr', 'a:r', 'a:endParaRPr'].includes(c.name))) return
      const text = p.all('a:r').map(r => r.child('a:t')?.text).join('')
      if (text.length > 128 || /[\r\n]/.test(text)) return

      const w = widths[j]
      const pad = Math.min(7.2, w / 10)
      const size = Math.min(18, h * 0.7, (w - pad * 2) / Math.max(1, Array.from(text).length))
      svg.push(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="white"/>`,
        `<text x="${x + pad}" y="${y + h / 2 + size * 0.35}" font-size="${size}"`,
        ` fill="${first ? 'white' : '#172B4D'}" font-weight="${first ? 700 : 400}">${escapeText(text)}</text>`,
      )
      x += w
    }
    y += h
  }
  svg.push('</svg>')
  const bytes = new TextEncoder().encode(svg.join(''))
  return 'data:image/svg+xml;base64,' + btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
}
