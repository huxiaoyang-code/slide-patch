import { LockKeyhole, Sparkles } from 'lucide-react'
import type {
  CanvasProps, Deck, Draft, EditState, Field, FrameProps, GenerateRequest,
  Plan, Project, Proposal, RewriteRequest, Selection, Shape, StudioProps, Target, ThemeId,
} from '../../src/contracts'
import { phrase, samplePlan, sampleState, shorter } from '../shared/sample'

type TextBox = Extract<Shape, { kind: 'text' }>
const heading = '门店系统升级进展'
const getText = (box: TextBox) => box.paragraphs[0].runs.map(run => run.text).join('')

// Synthetic pages only. Page 8 preserves the shared rich text and stable target IDs.
function layout({ title, pages }: Plan, theme: ThemeId): Deck {
  const { deck } = sampleState()
  const [sample, bar] = deck.slides[0].shapes as [TextBox, Shape]
  const slides = pages.map((page, i) => {
    const id = 's' + (i + 1)
    const cover = page.kind === 'cover'
    const dark = cover || (typeof theme === 'string' ? theme : theme.mode) === 'dark'
    const box = (key: string, name: string, text: string, y: number, size: number, bold: boolean): TextBox => ({
      ...sample, id: id + '-' + key, name, y, h: size * 1.75,
      font: { fontSize: size, color: dark ? '#ffffff' : '#142944', bold },
      paragraphs: [{ runs: [{ text }] }],
    })
    const shapes: Shape[] = [
      { ...bar, id: id + '-bar', y: cover ? 141 : 42, fill: dark ? '#54DBC4' : '#008850' },
      box('title', '标题', page.title, cover ? 178 : 72, cover ? 48 : 35, true),
      page.title === heading ? sample
        : box('body', '正文', page.subtitle || page.items.map(t => t.label + ' · ' + t.detail).join('    '),
          cover ? 268 : 156, 22, false),
      { id: id + '-graphic', kind: 'readonly', name: '装饰图形', reason: '示例中的组合图形仅供预览',
        editable: [], x: cover ? 650 : 44, y: cover ? 74 : 268, w: cover ? 270 : 870, h: cover ? 392 : 208 },
    ]
    return { id, background: dark ? '#122846' : '#FFFFFF', shapes }
  })
  return { ...deck, title, slides }
}

function example(): Project {
  const plan = samplePlan()
  const titles = [
    '门店系统升级', '试点概况', '准备工作', '验证范围', '收银系统', '库存同步', '数据核对', heading,
    '门店反馈', '上线节奏', '设备检查', '系统切换', '人员培训', '异常处理', '服务保障',
    '验收标准', '区域协同', '复盘重点', '下一步工作', '总结与建议',
  ]
  return { deck: layout({ title: '试点进度', pages: titles.map((title, i) => ({
    ...plan.pages[i ? 1 + (i - 1) % 5 : 0], title,
  })) }, 'light') }
}

function selectedText(element: HTMLElement) {
  const selected = element.ownerDocument.getSelection()
  if (!selected?.rangeCount || selected.isCollapsed) return
  const range = selected.getRangeAt(0)
  if (!element.contains(range.commonAncestorContainer)) return
  const before = range.cloneRange()
  before.selectNodeContents(element)
  before.setEnd(range.startContainer, range.startOffset)
  const start = before.toString().length
  return { start, end: start + range.toString().length }
}

function textRuns(box: TextBox, range?: Selection['range']) {
  let offset = 0
  return box.paragraphs[0].runs.map(({ text, style }, i) => {
    const start = range ? Math.max(0, range.start - offset) : 0
    const end = range ? Math.min(text.length, range.end - offset) : 0
    offset += text.length
    return <span key={i} style={{ color: style?.color, fontWeight: style?.bold ? 700 : undefined }}>
      {end <= start ? text : <>{text.slice(0, start)}<mark style={{ background: '#cfe5ff', color: 'inherit' }}>
        {text.slice(start, end)}</mark>{text.slice(end)}</>}
    </span>
  })
}

function Frame({ slide, width, height, controls }: FrameProps & { controls?: CanvasProps }) {
  const x = (value: number) => 100 * value / width + '%'
  const y = (value: number) => 100 * value / height + '%'
  const selection = controls?.selection ?? []
  const anchor = slide.shapes.find(s => s.id === selection.at(-1)?.shapeId)
  return <div style={{ position: 'relative', width: '100%', aspectRatio: width / height,
    background: slide.background, containerType: 'inline-size', overflow: 'hidden' }}
    onClick={controls ? () => controls.onSelect([]) : undefined}>
    {slide.shapes.map(s => {
      const target = { slideId: slide.id, shapeId: s.id }
      const active = selection.find(t => t.shapeId === s.id && t.slideId === slide.id)
      const locked = controls?.locks.some(t => t.slideId === slide.id && t.shapeId === s.id)
      const toggle = (multi: boolean, range?: Selection['range']) => {
        const next = range ? { ...target, range } : target
        controls?.onSelect(!multi ? [next] : active ? selection.filter(t => t !== active) : [...selection, next])
      }
      const font = s.kind === 'text' ? s.font : undefined
      return <div key={s.id} {...(controls && {
        'data-shape-id': s.id, role: 'button', tabIndex: 0, 'aria-label': s.name, 'aria-pressed': !!active,
      })} style={{
        position: 'absolute', left: x(s.x), top: y(s.y), width: x(s.w), height: y(s.h),
        background: s.fill, boxShadow: active ? '0 0 0 2px #326ce5' : undefined,
        userSelect: controls && font ? 'text' : 'none', cursor: controls ? 'pointer' : undefined,
        textAlign: s.kind === 'text' ? s.align : undefined, whiteSpace: 'pre-wrap', lineHeight: 1.4,
        color: font?.color, fontWeight: font?.bold ? 700 : 400, fontSize: 100 * (font?.fontSize ?? 18) / width + 'cqw',
      }} onClick={controls ? e => {
        e.stopPropagation()
        const start = s.kind === 'text' ? getText(s).indexOf(phrase) : -1
        const range = e.detail === 2 && start >= 0
          ? { start, end: start + phrase.length } : selectedText(e.currentTarget)
        toggle(e.ctrlKey || e.metaKey || e.shiftKey, range)
      } : undefined} onKeyDown={controls ? e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          toggle(e.ctrlKey || e.metaKey || e.shiftKey)
        }
      } : undefined}>
        {s.kind === 'text' && textRuns(s, active?.range)}
        {s.kind === 'readonly' && <svg width="100%" height="100%" viewBox={'0 0 ' + s.w + ' ' + s.h} aria-hidden>
          {Array.from({ length: 10 }, (_, j) => {
            const h = s.h * (0.2 + 0.08 * j)
            return <rect key={j} x={s.w * j / 10} y={s.h - h} width={s.w * 0.075} height={h}
              fill={j < 8 ? '#18b69e' : '#8faccf'} opacity={0.38 + j * 0.06} rx="5" />
          })}
        </svg>}
        {locked && <LockKeyhole size={15} style={{ position: 'absolute', right: 0, top: 2, color: '#09976c' }} />}
      </div>
    })}
    {controls && anchor?.kind === 'text' && <button type="button" aria-label="AI 修改"
      style={{ position: 'absolute', top: y(anchor.y < 66 ? anchor.y + anchor.h + 8 : anchor.y - 66),
        right: x(width - anchor.x - anchor.w), display: 'flex', alignItems: 'center', gap: 6,
        background: '#295ddb', color: 'white', fontSize: 13, padding: '6px 10px', borderRadius: 7,
        border: 0, cursor: 'pointer', boxShadow: '0 4px 10px #19284828' }}
      onClick={e => { e.stopPropagation(); controls.onRequestAI(selection) }}>
      <Sparkles size={15} />AI 修改
    </button>}
  </div>
}

// Fixtures have a single paragraph. Only rewrite a changed span inside one run.
function replaceText(box: TextBox, range: Selection['range'], value: string) {
  const text = getText(box)
  const next = range ? text.slice(0, range.start) + value + text.slice(range.end) : value
  let start = 0, tail = 0
  const limit = Math.min(text.length, next.length)
  while (start < limit && text[start] === next[start]) start++
  while (tail < limit - start && text.at(-1 - tail) === next.at(-1 - tail)) tail++
  let offset = 0
  for (const run of box.paragraphs[0].runs) {
    const end = offset + run.text.length
    if (offset <= start && text.length - tail <= end) {
      run.text = next.slice(offset, next.length - text.length + end)
      return
    }
    offset = end
  }
  throw Error('示例仅支持在单个格式段内替换文字，请缩小选区。')
}

type Snapshot = { target: Target; field: Field; before: Shape; after: Shape }
function findShape(state: EditState, target: Target) {
  const shape = state.deck.slides.find(s => s.id === target.slideId)?.shapes.find(s => s.id === target.shapeId)
  if (!shape) throw Error('找不到对象')
  return shape
}

function checkLocks(state: EditState, { target, field, before, after }: Snapshot) {
  const kind = field === 'text' ? 'content' : field === 'x' || field === 'y' ? 'position' : 'style'
  for (const lock of state.locks) {
    if (lock.slideId !== target.slideId || lock.shapeId !== target.shapeId) continue
    if (lock.kind === 'all' || lock.kind === kind) throw Error('该属性已锁定')
    if (lock.kind === 'literal' && before.kind === 'text' && after.kind === 'text'
      && getText(before).split(lock.value).length !== getText(after).split(lock.value).length)
      throw Error(lock.value + ' 已锁定')
  }
}

function edit(state: EditState, change: (copy: EditState) => void) {
  const copy = structuredClone(state)
  try {
    change(copy)
    return { ok: true as const, state: copy }
  } catch (error) {
    return { ok: false as const, reason: (error as Error).message }
  }
}

function patch(state: EditState, { scope, changes }: Proposal, label?: string) {
  return edit(state, copy => {
    if (scope.revision !== state.revision) throw Error('建议已过期')
    const inverse = changes.map(({ grantId, value }) => {
      const grant = scope.grants.find(g => g.id === grantId)
      if (!grant) throw Error('超出选区')
      const { target, field } = grant
      const shape = findShape(copy, target)
      if (!shape.editable.includes(field)) throw Error('只读属性')
      const before = structuredClone(shape)
      if (field === 'text' && shape.kind === 'text' && typeof value === 'string')
        replaceText(shape, target.range, value)
      else if ((field === 'color' || field === 'fontSize' || field === 'bold') && shape.kind === 'text')
        Object.assign(shape.font, { [field]: value })
      else if (field !== 'text') Object.assign(shape, { [field]: value })
      else throw Error('需要文本')
      const record = { target, field, before, after: structuredClone(shape) }
      checkLocks(copy, record)
      return record
    })
    if (label !== undefined) {
      copy.revision++
      copy.history.push({ id: 'edit-' + copy.revision, label, scope, changes, inverse, undone: false })
    }
  })
}

function restore(state: EditState, id: string, undo: boolean) {
  return edit(state, copy => {
    const entry = copy.history.find(item => item.id === id)
    if (!entry || entry.undone === undo) throw Error('该记录不可操作')
    for (const item of entry.inverse as Snapshot[]) {
      const shape = findShape(copy, item.target)
      if (JSON.stringify(shape) !== JSON.stringify(undo ? item.after : item.before))
        throw Error('此对象有后续修改')
      checkLocks(copy, item)
      Object.assign(shape, structuredClone(undo ? item.before : item.after))
    }
    copy.revision++
    entry.undone = undo
  })
}

export function createFixtures() {
  const log = {
    rewrites: [] as RewriteRequest[], generates: [] as GenerateRequest[], applies: [] as Proposal[],
    exports: [] as Project[], downloads: [] as string[], saves: [] as Draft[],
  }
  const drafts = new Map<string, Draft>()
  const ports: StudioProps = {
    canvas: { SlideCanvas: props => <Frame {...props} controls={props} />, Thumbnail: Frame },
    edits: {
      preview: (state, proposal) => patch(state, proposal),
      apply(state, proposal, label) {
        log.applies.push(structuredClone(proposal))
        return patch(state, proposal, label)
      },
      undo: (state, id) => restore(state, id, true),
      redo: (state, id) => restore(state, id, false),
    },
    example,
    ai: {
      async generate(request) {
        log.generates.push(request)
        const { pages } = samplePlan()
        const title = request.material.split('\n')[0].slice(0, 16)
        return { title, pages: [{ ...pages[0], title },
          ...Array.from({ length: request.pageCount - 2 }, (_, i) => pages[1 + i % 4]), pages[5]] }
      },
      async rewrite(request) {
        log.rewrites.push(request)
        return request.targets.map(({ grantId, text }) => ({
          grantId, value: text.includes(phrase) ? text.replace(phrase, shorter)
            : text.includes(heading) ? text.replace(heading, '门店升级进展') : '精简版 · ' + text,
        }))
      },
    },
    layout: { layout },
    pptx: {
      async openPptx(original) { return { ...example(), original } },
      async exportPptx(project) { log.exports.push(project); return new Uint8Array([1]) },
    },
    drafts: {
      async list() { return [...drafts.values()].map(({ id, title, updatedAt }) => ({ id, title, updatedAt })) },
      async load(id) {
        const draft = drafts.get(id)
        if (!draft) throw Error('找不到草稿')
        return structuredClone(draft)
      },
      async save(draft) { drafts.set(draft.id, structuredClone(draft)); log.saves.push(draft) },
    },
    async download(_, filename) { log.downloads.push(filename) },
  }
  return { ports, log }
}
