import { z } from 'zod'
import type { EditPort, EditState, Field, Grant, Proposal, Selection, Shape, Slide } from '../contracts'
import { palette } from '../layout/palette'
import { protectedBy, selectionText } from '../studio/review'
import { describe, hex, insert, makeShape, objectSpec } from './scene'
import { overlap, runTools, textCollisions, type Run } from './loop'
import { visibility } from './visibility'

const system = [
  '你在编辑一个页面。目标直接来自 instruction。只改必要的部分，保留无关内容和已有视觉风格。可自主组合工具来完成有设计感的排版，避免机械地平均分栏。',
  'objects 是从底到顶的原稿。box=[x,y,w,h]。仅能写入 editable 声明的字段；空数组只读。若用户选中局部，其他对象仅用于理解画面。',
  '提交 {"tool":"patch","changes":[{"id":"对象id","set":{"x":20,"w":200}}]}。每次都基于原稿传完整修改集，勿返回未变化字段。不要改动用户未要求修改的文字和数字。',
  '文字的 runs 中 run 为片段编号。修改同框内某个数字、短语或样式时用 run 定位，不能用一个字号覆盖整框。选中文字时不填 run 默认改选区；保留换行。改写和样式可分别指定 run。图片只需给 w 或 h 即可联动等比缩放。',
  '仅 pageDesign=true 可额外在 patch 顶层提供 add（新增文字或图形数组）、remove（可删除对象 id 数组）、order（完整的最终层级 id 数组，新对象从 new1 起）。标题保护和锁优先。不得通过删建绕开保护。新标注必须依据可靠图像证据。',
  '如果任务是突出某个局部，请检查与周围物件的对比、留白和遮挡。尺寸要有明显的视觉变化。若放不下或超出权限，尝试允许的方案；仍有冲突就 blocked 说明原因。',
  '片段编号从 1 开始，必须照抄输入 run 值。每一个片段独立写入。示例：要改某框第2段文案、放大第3段数字，仅需 {"tool":"patch","changes":[{"id":"原id","run":2,"set":{"text":"新文案"}},{"id":"原id","run":3,"set":{"fontSize":36}}]}。不动的片段整项省略。不要重写前缀、标点。禁止清空或合并各段。',
].join('\n')
const action = z.strictObject({
  tool: z.literal('patch'),
  changes: z.array(z.strictObject({
    id: z.union([z.string(), z.int().nonnegative().transform(String)]), run: z.int().min(1).optional(),
    set: z.strictObject({
      x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive(),
      rotation: z.number().min(-360).max(360), fontSize: z.number().min(1).max(400),
      text: z.string().max(8000), align: z.enum(['left','center','right']),
      bold: z.boolean(), color: hex, fill: hex,
    }).partial(),
  })).max(300).default([]),
  add: z.array(insert).max(80).optional(), remove: z.array(z.string()).max(150).optional(),
  order: z.array(z.string()).max(500).optional(),
})
type Edit = { state: EditState; page: number; selection: Selection[]; instruction: string; imported: boolean; edits: EditPort
  checkExport?: (proposal: Proposal) => Promise<void> }
const inline: Field[] = ['text','bold','fontSize','color']

function runsOf(s: Shape) {
  if (s.kind !== 'text') return []
  let offset = 0, run = 0
  return s.paragraphs.flatMap((p, i) => {
    if (i) offset++
    return p.runs.map(r => {
      const start = offset
      offset += r.text.length
      return { run: ++run, text: r.text, style: r.style, range: { start, end: offset } }
    }).filter(r => r.text.length)
  })
}

// Derive all grants locally, before any model call. No model-supplied page, range,
// field name or grant can broaden this set. Only used grants enter history.
export function prepareEdit({ state, page, selection, instruction, imported, edits }: Edit) {
  const { deck } = state
  const slide = deck.slides[page]
  if (!slide || !instruction.trim() || instruction.length > 4000) throw Error('请选择页面并填写 1–4000 字的修改要求。')
  if (selection.some(t => t.slideId !== slide.id || !slide.shapes.some(s => s.id === t.shapeId)))
    throw Error('选区已失效。')
  const pageDesign = !selection.length && !imported && !slide.shapes.some(s => s.source)
  const titleFixed = /(?:标题.{0,4}(?:不[变动改]|别[动改]|保持|保留|锁定)|(?:不[要许]?|别)(?:改[变动]?|动|调整|修改).{0,3}标题|(?:保留|锁定)标题)/.test(instruction)
  const copyFixed = /(?:不(?:要)?(?:改变|修改|改动|改).{0,10}(?:文字|文案|原文)|(?:文字|文案|原文).{0,3}(?:保持|别动|不[变改动]))/.test(instruction)
  const structureFixed = /不(?:要)?(?:增删|删除|新增|添加)|保留所有对象/.test(instruction)
  const key = (id: string, run: number | undefined, field: string) => JSON.stringify([id, run, field])
  const grants = new Map<string, Grant>()
  const removable = new Set<string>()
  const fixed = new Set<string>()
  const objects = slide.shapes.map(s => {
    const target = selection.length ? selection.find(t => t.shapeId === s.id) : { slideId: slide.id, shapeId: s.id } as Selection
    const locks = state.locks.filter(l => l.slideId === slide.id && l.shapeId === s.id)
    const frozen = !target || titleFixed && (/(?:^(?:主?标题|title)(?:\d+|\s|$)|_HEAD$)/i.test(s.name) || s.id === slide.id + '-title')
    if (frozen || !s.editable.length || locks.some(l => l.kind === 'all' || l.kind === 'position')) fixed.add(s.id)
    if (!frozen && pageDesign && !structureFixed && !(copyFixed && s.kind === 'text') && s.kind !== 'readonly' && !locks.length && s.editable.length) removable.add(s.id)
    const parts = runsOf(s)
    const permit = (address: Selection, fields: Field[], run?: number) => {
      const range = address.range
      const partial = range && parts.some(({ range: part }) => part.start < range.end && part.end > range.start &&
        (part.start < range.start || part.end > range.end))
      const enabled = fields.filter(f => !frozen && !(copyFixed && f === 'text') && !protectedBy(state, address, f) &&
        (!range || inline.includes(f) && (!partial || f === 'text')))
      for (const field of enabled) grants.set(key(s.id, run, field),
        { id: 'a' + grants.size, target: address, field })
      return enabled
    }
    const editable = target ? permit(target, s.editable) : []
    const runs = parts.map(r => {
      const subset = !target?.range || r.range.start >= target.range.start && r.range.end <= target.range.end
      const fields = target && subset && editable.length ? permit({ ...target, range: r.range }, s.editable, r.run) : []
      return { run: r.run, text: r.text, style: r.style, editable: fields }
    })
    return { ...describe(s), editable, removable: removable.has(s.id), runs: runs.length > 1 ? runs : undefined,
      selection: target?.range && s.kind === 'text' ? selectionText(s, target) : undefined,
      protectedLiterals: locks.flatMap(l => l.kind === 'literal' ? [l.value] : []) }
  })
  if (!grants.size && !pageDesign) throw Error('当前范围没有可编辑的属性。请检查锁定设置或选区。')
  const original = { width: deck.width, height: deck.height, slide }
  const nonce = crypto.randomUUID()
  function compile(input: unknown) {
    const { changes, add = [], remove = [], order } = action.parse(input)
    const proposal: Proposal = { scope: { revision: state.revision, grants: [] }, changes: [] }
    for (const { id, run, set } of changes) {
      const s = slide.shapes.find(o => o.id === id)
      if (!s) throw Error('对象不属于本页：' + id.slice(0, 60))
      if (s.kind === 'readonly' && s.w && s.h) {
        if (set.w) set.h = set.w * s.h / s.w
        else if (set.h) set.w = set.h * s.w / s.h
      }
      for (const [field, value] of Object.entries(set)) {
        const grant = grants.get(key(id, run, field))
        if (!grant) throw Error('未授权的修改：' + id + ' ' + field + (run ? ' run ' + run : ''))
        if (field === 'text' && (typeof value !== 'string' || !value.trim()))
          throw Error('不允许用空文字清除原文，请仅替换对应 run 的内容。')
        proposal.scope.grants.push(grant)
        proposal.changes.push({ grantId: grant.id, value })
      }
    }
    if (add.length || remove.length || order) {
      if (!pageDesign || structureFixed && (add.length || remove.length) || remove.some(id => !removable.has(id)))
        throw Error('当前范围不允许该结构调整。')
      const created = add.map((obj, i) => makeShape(obj, nonce + '-' + i, { slide, colors: palette(deck.theme ?? 'light') }))
      const sequence = order?.map(id => /^new\d+$/.test(id) ? created[Number(id.slice(3))-1]?.id ?? id : id)
      if (fixed.size && sequence) throw Error('涉及受保护对象时保留原层级。')
      proposal.scope.pageDesign = slide.id
      proposal.structural = { slideId: slide.id, add: created, remove, order: sequence }
    }
    const preview = edits.preview(state, proposal)
    if (!preview.ok) throw Error(preview.reason)
    const updated = preview.state.deck.slides[page]
    if (!updated.shapes.length) throw Error('不能清空页面。')
    return { frame: { ...original, slide: updated }, result: proposal }
  }
  return { original, compile, fixed, input: { width: deck.width, height: deck.height,
    background: slide.background, objects, pageDesign, selected: selection.map(s => s.shapeId), instruction } }
}

function conflicts(before: Slide, after: Slide, fixed: Set<string>) {
  const problems: string[] = []
  const old = new Map(before.shapes.map((s, i) => [s.id, { s, i }]))
  for (const [i, front] of after.shapes.entries()) {
    const earlier = old.get(front.id)
    for (let j = 0; j < i; j++) {
      const back = after.shapes[j]
      if (back.kind !== 'text' && !fixed.has(back.id)) continue
      const previous = old.get(back.id)
      const base = earlier && previous && earlier.i > previous.i ? overlap(previous.s, earlier.s) : 0
      // Text and photos can grow inside their existing coloured background.
      // Keep the background locked, but don't count that as new occlusion.
      if (back.kind === 'rect' && !back.geometry && earlier && base > 0 &&
        base >= earlier.s.w * earlier.s.h - .001 &&
        overlap(front, back) >= front.w * front.h - .001) continue
      if (overlap(front, back) > base + Math.max(1, .015 * Math.min(back.w * back.h, front.w * front.h)))
        problems.push(front.id + ' 新增遮挡 ' + back.id)
    }
  }
  const prior = new Set(textCollisions(before))
  return [...problems, ...textCollisions(after).filter(p => !prior.has(p))]
}

export async function editPage(run: Run, edit: Edit) {
  const { original, input, compile, fixed } = prepareEdit(edit)
  const existing = new Set(visibility(original.slide).issues)
  return runTools(run, { system: input.pageDesign ? system + '\n' + objectSpec : system, input, original, async apply(answer) {
      const candidate = compile(answer)
      await edit.checkExport?.(candidate.result)
      return candidate
    },
    check(frame, before, after) {
      for (const s of frame.slide.shapes) {
        if (s.kind !== 'readonly' || !s.editable.includes('w')) continue
        const old = original.slide.shapes.find(item => item.id === s.id)
        if (!old?.w || old.w === s.w) continue
        const delta = (s.w / old.w - 1) * 100
        after.issues.push(s.id + ' 图片宽度变化 ' + (delta > 0 ? '+' : '') + delta.toFixed(1) + '%' +
          (Math.abs(delta) < 4 ? '，肉眼几乎不可见。若用户要求明显改变大小，尝试利用页边留白或调整可移动的说明。' : ''))
      }
      return [...after.issues.filter(i => !before.issues.includes(i) && /溢出|越界/.test(i)),
        ...visibility(frame.slide).issues.filter(issue => !existing.has(issue)),
        ...conflicts(original.slide, frame.slide, fixed)]
    },
  })
}
