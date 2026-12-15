export const formats = '.docx,.xlsx,.pptx,.pdf,.txt,.md,.markdown,.csv,.tsv'
const binaryTypes = new Set(['docx', 'xlsx', 'pptx', 'pdf'])
const MiB = 1024 * 1024
export const maxSelected = 20
export const maxListed = 300
export const maxBytes = 48 * MiB
const maxChars = 12_000

export type SourceFile = {
  file: File
  path: string
  checked: boolean
  error?: string
  text?: string
}
const extension = (file: File) => file.name.split('.').pop()!.toLowerCase()
const privateFolder = /^(?:node_modules|__macosx|__pycache__|dist|vendor|build|\$recycle\.bin)$/i
const privateFile = /^(?:~\$|~|credentials?[._-]|secrets?[._-]|passwords?[._-]|id_rsa[._-]|api[_-]?keys?[._-])/i

export function visiblePath(file: File) {
  const path = (file.webkitRelativePath || file.name).replaceAll('\\', '/')
  return !privateFile.test(file.name) && !path.split('/').some(part => !part || part.startsWith('.') || privateFolder.test(part))
}

// Never use file paths as source material. Only the checklist may display them.
export function listSources(input: File[], previous: SourceFile[]) {
  const entries = previous.slice()
  const seen = new Set(previous.map(r => r.path))
  let excluded = 0, duplicate = 0, overLimit = 0
  const eligible: SourceFile[] = []
  for (const file of input) {
    const path = (file.webkitRelativePath || file.name).replaceAll('\\', '/')
    const ext = extension(file)
    if (!visiblePath(file) || !file.name.includes('.') || !formats.split(',').includes('.' + ext)) {
      excluded++
      continue
    }
    if (seen.has(path)) { duplicate++; continue }
    if (entries.length >= maxListed) { overLimit++; continue }
    seen.add(path)
    const limit = binaryTypes.has(ext) ? 12 : 2
    const error = file.size === 0 ? '文件为空' : file.size > limit * MiB ? '超过 ' + limit + ' MiB' : undefined
    const row = { file, path, checked: false, error }
    entries.push(row)
    if (!error) eligible.push(row)
  }
  const canCheck = canSelect([...previous.filter(r => r.checked), ...eligible])
  if (canCheck && !overLimit) for (const row of eligible) row.checked = true
  const notice = [
    excluded && '已跳过 ' + excluded + ' 个不支持、隐藏或临时文件',
    duplicate && '已跳过 ' + duplicate + ' 个同路径文件，更新资料请清空后重选',
    overLimit && '最多列出 ' + maxListed + ' 项，另有 ' + overLimit + ' 个未列出',
    (!canCheck || overLimit) && '请手动勾选资料（最多 20 份，共 48 MiB）',
  ].filter(Boolean).join('。')
  return { entries, notice }
}

export function canSelect(selected: SourceFile[]) {
  return selected.length <= maxSelected && selected.reduce((sum, r) => sum + r.file.size, 0) <= maxBytes
}

function plainText(buffer: ArrayBuffer) {
  const b = new Uint8Array(buffer)
  if (b[0] === 255 && b[1] === 254) return new TextDecoder('utf-16le', { fatal: true }).decode(b)
  if (b[0] === 254 && b[1] === 255) return new TextDecoder('utf-16be', { fatal: true }).decode(b)
  if (b.includes(0)) throw new Error('无法识别为文本，请另存为 UTF-8')
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b) }
  catch { return new TextDecoder('gb18030', { fatal: true }).decode(b) }
}

// A row like "北区,1,100,92" contains two separate numbers, not 1,100.
// Keep thousands separators inside quoted fields; separate adjacent numeric
// columns in the preview so the AI and local number checks see the same values.
function distinguishColumns(raw: string) {
  let quoted = false
  return raw.replace(/"|,(?=\d)/g, (mark, i) => {
    if (mark === '"') quoted = !quoted
    return mark === ',' && !quoted && /\d/.test(raw[i - 1]) ? ', ' : mark
  })
}

export async function readSource(file: File, signal?: AbortSignal) {
  const ext = extension(file)
  const raw = ext === 'pdf' ? await (await import('./pdf')).readPdf(file, signal)
    : binaryTypes.has(ext) ? await (await import('./office')).readOffice(file)
    : plainText(await file.arrayBuffer())
  const body = ext === 'tsv' ? raw.replaceAll('\t', ' | ') : ext === 'csv' ? distinguishColumns(raw) : raw
  const text = body.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/[ \t]+/g, ' ').replace(/ *\n(?: *\n)*/g, '\n').trim()
  if (!text) throw new Error('未读到正文，图片或扫描件请先转成文字')
  if (text.length > 600_000) throw new Error('正文过长，请拆分到 60 万字以内')
  return text
}

function cut(text: string, width: number) {
  if (text.length <= width) return text
  // Prefer complete rows/sentences, then avoid splitting a number or a surrogate pair.
  for (let i = width; i >= width * 0.65; i--) {
    if (/[。！？；\n]/.test(text[i - 1])) return text.slice(0, i)
  }
  let end = width
  while (end > 0 && /[\d+\-.,%年月日]/.test(text[end - 1]) && /[\d.,%年月日]/.test(text[end])) end--
  return text.slice(0, end || width).replace(/[\ud800-\udbff]$/, '')
}

// Allocate small files in full, then share the remaining space among long ones.
// Preserve opening context and rank later sections by the user's words. Only
// selected passages go to Anna, in their original order, exactly as previewed.
function excerpt(text: string, budget: number, terms: string[]) {
  if (text.length <= budget) return text
  const width = Math.min(360, Math.floor(budget / 3) - 4)
  const blocks: { start: number; part: string; score: number }[] = []
  for (let at = 0; at < text.length;) {
    const part = cut(text.slice(at, at + width + 1), width)
    const lower = part.toLowerCase()
    const score = terms.reduce((n, term) => n + Number(lower.includes(term)), 0)
    blocks.push({ start: at, part, score: at === 0 ? Infinity : score })
    at += part.length
  }
  // When nothing matches, cover the end as well as the beginning.
  blocks[blocks.length - 1].score += 0.5
  const picks = blocks.sort((a, b) => b.score - a.score).slice(0, Math.floor(budget / (width + 3)))
    .sort((a, b) => a.start - b.start)
  let result = '', end = 0
  for (const pick of picks) {
    result += (pick.start !== end ? '\n…\n' : '') + pick.part
    end = pick.start + pick.part.length
  }
  return (result + (end < text.length ? '…' : '')).trim()
}

export function prepareSources(texts: string[], instruction: string) {
  if (!texts.length) return []
  if (texts.length > maxSelected || texts.some(t => !t.trim())) throw new Error('请选择 1–20 份已读出的资料。')
  const terms = [...new Set([...instruction.toLowerCase().matchAll(/(?=(\p{Script=Han}{2}))|[a-z0-9]{2,}/gu)]
    .map(m => m[1] || m[0]))].slice(0, 24)
  const result: string[] = []
  // Reserve JSON overhead for the instruction and settings even for quote-heavy CSV.
  const escapeCost = texts.reduce((sum, t) => sum + JSON.stringify(t).length - 2 - t.length, 0)
  let left = escapeCost > 8_000 ? 9_000 : maxChars
  const ordered = texts.map((text, i) => ({ text, i })).sort((a, b) => a.text.length - b.text.length)
  ordered.forEach(({ text, i }, index) => {
    const budget = Math.floor(left / (ordered.length - index))
    const value = excerpt(text, budget, terms)
    result[i] = value
    left -= value.length
  })
  return result
}
