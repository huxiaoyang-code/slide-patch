import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight, Check, ChevronRight, History, Info, LoaderCircle, LockKeyhole,
  MousePointer2, PencilLine, Plus, Redo2, SlidersHorizontal, Sparkles, Type, Undo2, X,
} from 'lucide-react'
import { ModelPicker, type Choice } from './ModelPicker'
import { ModelUsage } from './ModelUsage'
import type { ModelReport } from './models'
import { photoSourceUrl } from '../photos/sourceUrl'
import type { EditState, Field, FieldValues, Lock, Selection, Shape, Slide } from '../contracts'
import {
  fieldNames, lockNames, objectAt, protectedBy, sameObject, selectionText, textOf, unavailable,
} from './review'
import s from './studio.module.css'

export type Tab = 'ai' | 'props' | 'history' | 'info'
type Props = {
  state: EditState
  slide: Slide
  selection: Selection[]
  tab: Tab
  focus: number
  thinking: boolean
  model?: Choice
  generation?: ModelReport
  lastRewrite?: ModelReport
  instruction: string
  setInstruction(text: string): void
  setTab(tab: Tab): void
  select(targets: Selection[]): void
  lock(lock: Lock): void
  modify(field: Field, value: FieldValues[Field]): void
  rewrite(includePage?: boolean): void
  stop(): void
  restore(id: string, redo: boolean): void
}

export function Inspector(props: Props) {
  const { tab, setTab, state, slide, selection, select, restore, thinking } = props
  const target = selection[0]
  const shape = target && objectAt(state, target)
  const single = selection.length === 1 && shape
  const selectedText = single && shape.kind === 'text' ? selectionText(shape, target) : ''
  const limited = tab !== 'info' ? [] : state.deck.slides.flatMap((page, i) => page.shapes
    .filter(item => item.kind === 'readonly' || !item.editable.length)
    .map(item => ({ page: i + 1, item })))

  if (tab === 'history' || tab === 'info') return <>
    <div className={s.paneTitle}>
      {tab === 'history' ? <><History />修改记录</> : <><Info />文稿详情</>}
      <button aria-label="关闭面板" onClick={() => setTab('ai')}><X /></button>
    </div>
    <div className={s.paneScroll}>
      {tab === 'history' ? <>
        <p className={s.muted}>{state.history.length
          ? '可以单独撤销或重做一项修改。有关联的修改会先检查冲突。'
          : '确认修改后，可以在这里单独撤销。'}</p>
        {state.history.slice().reverse().map(h => <div key={h.id} className={s.entry}>
          <div><b>{h.label}</b><small>{h.undone ? '已撤销' : '已应用'}</small></div>
          <button className={s.outline} onClick={() => restore(h.id, h.undone)}>
            {h.undone ? <><Redo2 />重做</> : <><Undo2 />撤销</>}
          </button>
        </div>)}
      </> : <>
        <ModelUsage report={props.generation} label="生成记录" />
        <ModelUsage report={props.lastRewrite} label="最近一次改写" />
        <h3>文稿中的对象</h3>
        <p className={s.muted}>可编辑 {state.deck.slides.reduce((n, p) => n + p.shapes.length, 0) - limited.length} 个
          <span> · 只读 {limited.length} 个</span></p>
        {state.deck.warnings.map((warning, i) => <p key={i} className={s.warning}>{warning}</p>)}
        {!!state.deck.photoSources?.length && <h3>配图来源</h3>}
        {state.deck.photoSources?.map(item => <div className={s.entry} key={item.page}>
          <div>第 {item.page} 页 · {item.title}
            <small>{item.license || '请在原网页核实使用许可。'}</small>
            {photoSourceUrl(item.url) && <a href={photoSourceUrl(item.url)} target="_blank" rel="noreferrer noopener">原网页</a>}
          </div>
        </div>)}
        {limited.map(({ page, item }) => <div key={page + ':' + item.id} className={s.entry}>
          <div>第 {page} 页 · {item.name}<small>{item.kind === 'readonly' ? item.reason : '未开放可编辑属性'}</small></div>
        </div>)}
      </>}
    </div>
  </>

  return <>
    <div className={s.tabs}>
      <button aria-pressed={tab === 'ai'} onClick={() => setTab('ai')}><Sparkles />AI 修改</button>
      <button disabled={thinking} aria-pressed={tab === 'props'} onClick={() => setTab('props')}><SlidersHorizontal />属性</button>
    </div>
    <div className={s.paneScroll}>
      {!shape ? <>
        <ModelUsage report={props.generation} label="生成记录" />
        <div className={s.empty}>
          <MousePointer2 />
          <h3>选择要修改的内容</h3>
          <p>在画布上选择对象或选中一段文字，按 <kbd>Ctrl K</kbd> 输入修改要求。</p>
        </div>
        <div className={s.listHead}><h3>本页对象</h3><small>{slide.shapes.length}</small></div>
        {slide.shapes.map(item => <button className={s.object} key={item.id}
          onClick={() => select([{ slideId: slide.id, shapeId: item.id }])}>
          <span>{item.name}</span>
          <small>{item.kind === 'readonly' || !item.editable.length ? '只读' :
            item.kind === 'text' ? '文字' : '图形'}</small><ChevronRight />
        </button>)}
        <button className={s.more} onClick={() => setTab('info')}><Info />可编辑范围与导入提示</button>
      </> : <>
        <div className={s.listHead}>
          <h3><Type />{single ? shape.name : '已选 ' + selection.length + ' 个对象'}</h3>
          <small>{single ? target.range ? '局部文字' : '整个对象' : '多选'}</small>
        </div>
        {tab === 'ai' && single && selectedText && <blockquote className={s.quote}>{selectedText}</blockquote>}
        {selection.map(item => {
          const obj = objectAt(state, item)
          return obj && <div key={JSON.stringify(item)}>
            {!single && obj.kind === 'text' && <blockquote className={s.quote}>{selectionText(obj, item)}</blockquote>}
            <LockPanel {...props} shape={obj} target={item} multi={!single} />
          </div>
        })}
        {tab === 'ai' ? <Composer key={JSON.stringify(selection)} {...props} /> : single ?
          <Properties key={JSON.stringify([target, state.history.length])} {...props} shape={shape} target={target} />
          : <p className={s.muted}>请选择一个对象调整属性。多选时可以一起改写文字。</p>}
      </>}
    </div>
  </>
}

function LockPanel({ target, shape, state, lock, multi, thinking }: Props & {
  shape: Shape; target: Selection; multi: boolean
}) {
  const [open, setOpen] = useState(false)
  const [literal, setLiteral] = useState('')
  if (shape.kind === 'readonly' || !shape.editable.length) return null
  const text = shape.kind === 'text' ? textOf(shape) : ''
  const { slideId, shapeId } = target
  const locks = state.locks.filter(l => sameObject(l, target))
  const numbers = [...new Set(text.match(/\d+(?:[.,:/-]\d+)*(?:[%％年月日])?/g))]
  const toggle = (value: string) => lock({ slideId, shapeId, kind: 'literal', value })
  return (
    <div className={s.protection}>
      <button className={s.lockBar} aria-expanded={open} onClick={() => setOpen(!open)}>
        <LockKeyhole />
        {multi && <b>{shape.name}</b>}
        {locks.length ? locks.map((l, i) => <span key={i}>{l.kind === 'literal' ? l.value : lockNames[l.kind]} 已锁定</span>)
          : '设置保护'}
        <ChevronRight />
      </button>
      {open && <fieldset disabled={thinking}>
        <div className={s.chips}>
          {(Object.keys(lockNames) as (keyof typeof lockNames)[]).map(kind =>
            <button key={kind} aria-pressed={locks.some(l => l.kind === kind)}
              onClick={() => lock({ slideId, shapeId, kind })}>{lockNames[kind]}</button>)}
        </div>
        {text && <>
          <small>锁住框内数字或日期，保留原文和出现次数。</small>
          <div className={s.chips}>
            {[...new Set([...locks.flatMap(l => l.kind === 'literal' ? [l.value] : []), ...numbers])].map(value => {
              const active = locks.some(l => l.kind === 'literal' && l.value === value)
              return <button key={value} aria-pressed={active} onClick={() => toggle(value)}>
                {active && <Check />}{value}
              </button>
            })}
          </div>
          <form className={s.inline} onSubmit={e => {
            e.preventDefault()
            if (!literal.trim() || !text.includes(literal.trim())) return
            toggle(literal.trim())
            setLiteral('')
          }}>
            <input aria-label="保护原文" placeholder="输入框内原文" value={literal}
              onChange={e => setLiteral(e.target.value)} />
            <button aria-label="添加保护" className={s.outline}
              disabled={!literal.trim() || !text.includes(literal.trim()) ||
                locks.some(l => l.kind === 'literal' && l.value === literal.trim())}><Plus /></button>
          </form>
        </>}
      </fieldset>}
    </div>
  )
}

function Composer({ instruction, setInstruction, thinking, state, selection, rewrite, stop, focus, model, lastRewrite }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [includePage, setIncludePage] = useState(false)
  const reason = unavailable(state, selection, 'text')
  useEffect(() => { if (focus) ref.current?.focus() }, [focus])
  if (reason) return <p className={s.warning}>{reason}</p>
  return (
    <form className={s.composer} onSubmit={e => { e.preventDefault(); rewrite(includePage) }}>
      <label>修改要求
        <textarea ref={ref} rows={4} value={instruction} disabled={thinking}
          placeholder="例如，精简表达，保留原意和数字…" onChange={e => setInstruction(e.target.value)}
          onKeyDown={e => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing)
              e.currentTarget.form?.requestSubmit()
          }} />
      </label>
      <div className={s.chips}>
        {['精简表达', '更正式', '突出重点'].map(prompt => <button key={prompt} type="button" disabled={thinking}
          onClick={() => { setInstruction(prompt); ref.current?.focus() }}>{prompt}</button>)}
      </div>
      <label className={s.inline}>
        <input type="checkbox" checked={includePage} disabled={thinking}
          onChange={e => setIncludePage(e.target.checked)} />附带同页上下文
      </label>
      {model && <ModelPicker choice={model} disabled={thinking} />}
      <button className={s.primary} disabled={thinking || !!model?.blocked || !instruction.trim()}>
        {thinking ? <><LoaderCircle className={s.spin} />正在生成…</> : <><Sparkles />生成建议</>}
      </button>
      {thinking && <button type="button" className={s.outline} onClick={stop}>停止等待</button>}
      <small>{includePage ? '另发送本页可读取文字的前 600 字供参考，仍只允许改写选区。' : '仅发送选中文字、选区内的保护原文与指令。'}确认前不会写入文稿。</small>
      {!thinking && <ModelUsage report={lastRewrite} label="最近一次改写" />}
    </form>
  )
}

function currentValue(shape: Shape, target: Selection, field: Field) {
  if (field === 'fill') return shape.fill ?? '#FFFFFF'
  if (field === 'x' || field === 'y') return String(shape[field])
  if (shape.kind !== 'text') return ''
  if (field === 'text') return selectionText(shape, target)
  if (field === 'align') return shape.paragraphs[0]?.align ?? shape.align
  return String(shape.paragraphs[0]?.runs[0]?.style?.[field] ?? shape.font[field])
}

function Properties({ state, shape, target, select, modify }: Props & { shape: Shape; target: Selection }) {
  const fields = target.range ? shape.editable.filter(f => f === 'text') : shape.editable
  const [field, setField] = useState(fields.find(f => !protectedBy(state, target, f)) ?? fields[0])
  const [value, setValue] = useState(field ? currentValue(shape, target, field) : '')
  if (shape.kind === 'readonly' || !field) return <p className={s.warning}>
    {shape.kind === 'readonly' ? shape.reason : '此对象只读。'}</p>
  const numeric = field === 'x' || field === 'y' || field === 'fontSize'
  const disabled = protectedBy(state, target, field)
  return (
    <form className={s.composer} onSubmit={e => {
      e.preventDefault()
      modify(field, numeric ? Number(value) : field === 'bold' ? value === 'true' : value)
    }}>
      <label>修改属性
        <select value={field} onChange={e => {
          const next = e.target.value as Field
          setField(next)
          setValue(currentValue(shape, target, next))
        }}>
          {fields.map(f => <option key={f} value={f}>{fieldNames[f]}{protectedBy(state, target, f) ? ' · 已锁定' : ''}</option>)}
        </select>
      </label>
      <label>{fieldNames[field]}{numeric && ' (pt)'}
        {field === 'text' ?
          <textarea rows={5} disabled={disabled} value={value} onChange={e => setValue(e.target.value)} />
          : field === 'align' || field === 'bold' ?
            <select value={value} disabled={disabled} onChange={e => setValue(e.target.value)}>
              {Object.entries(field === 'bold' ? { true: '加粗', false: '常规' }
                : { left: '左对齐', center: '居中', right: '右对齐' })
                .map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
            : <input type={numeric ? 'number' : 'color'} value={value} step="any" required disabled={disabled}
              onChange={e => setValue(e.target.value)} />}
      </label>
      <button className={s.primary} disabled={disabled || value === currentValue(shape, target, field)}>
        <PencilLine />应用修改
      </button>
      {target.range && <button type="button" className={s.more}
        onClick={() => select([{ slideId: target.slideId, shapeId: target.shapeId }])}>
        选择整个文本框以调整样式和位置<ArrowRight />
      </button>}
    </form>
  )
}
