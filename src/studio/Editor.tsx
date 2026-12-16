import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, ChevronLeft, ChevronRight, CircleAlert, Download, History, Info, Layers, PanelLeft,
  Redo2, Save, Sparkles, Undo2, X,
} from 'lucide-react'
import type { Draft, EditResult, Field, FieldValues, Lock, ModelReport, Selection, StudioProps } from '../contracts'
import { palette } from '../layout/palette'
import { useModel } from './ModelPicker'
import { photoEditHint } from './photoEditHint'
import { ColorDialog } from './Colors'
import { editableState } from './recolor'
import colors from './colors.module.css'
import { Inspector, type Tab } from './Inspector'
import { ReviewPane } from './ReviewPane'
import { editPage } from '../agent/edit'
import {
  afterDesign, authorize, checkedProposal, errorMessage, evaluate, fieldNames, objectAt, prepareRewrite,
  reconfirm, selectionText, startReview, toggleLock, unavailable, type Review,
} from './review'
import s from './studio.module.css'

type Props = {
  initial: Draft
  saved: boolean
  generation?: ModelReport[]
  photoReceipt?: string
  ports: StudioProps
  onHome(): void
}
type Notice = { text: string; error?: boolean }

export function Editor({ initial, saved, generation = [], photoReceipt, ports, onHome }: Props) {
  const picker = useModel(ports.ai.models, 'rewrite')
  const [receipt, setReceipt] = useState<ModelReport>()
  const [reports, setReports] = useState<ModelReport[]>([])
  const [progress, setProgress] = useState('')
  const [design, setAgent] = useState<boolean>()
  const agent = ports.ai.turn && (design ?? !!picker.models?.length)
  const active = useRef<AbortController | null>(null)
  const { edits, canvas: { SlideCanvas, Thumbnail } } = ports
  const [state, setState] = useState(() => editableState(initial))
  const [choosingColors, setChoosingColors] = useState(false)
  const { deck, history, revision } = state
  const [page, setPage] = useState(() => Math.max(0, deck.slides.findIndex(p => p.id === initial.slideId)))
  const slide = deck.slides[page]
  const [selection, setSelection] = useState<Selection[]>([])
  const [tab, setTab] = useState<Tab>('ai')
  const [focus, setFocus] = useState(0)
  const [showPages, setShowPages] = useState(true)
  const [instruction, setInstruction] = useState('')
  const photoHint = photoEditHint(instruction, slide, page + 1, deck.warnings)
  const [thinking, setThinking] = useState(false)
  const [review, setReview] = useState<Review>()
  const [after, setAfter] = useState(true)
  const [notice, setNotice] = useState<Notice>()
  const [savedAt, setSavedAt] = useState(saved ? revision : -1)
  const [busy, setBusy] = useState<'save' | 'download'>()
  const [overflow, setOverflow] = useState<string[]>([])
  const requestId = useRef(0)
  const waiting = useRef(false)
  const currentRevision = useRef(revision)
  const activeThumb = useRef<HTMLButtonElement>(null)
  const inspector = useRef<HTMLElement>(null)
  const leave = useRef<HTMLDialogElement>(null)
  const canRewrite = !review && !thinking && !unavailable(state, selection, 'text')
  const dirty = savedAt !== revision
  const undo = history.slice().reverse().find(h => !h.undone)
  const redo = history.find(h => h.undone)
  const last = deck.slides.length - 1

  const proposal = useMemo(() => review && checkedProposal(review), [review])
  const preview = useMemo(() => proposal && evaluate(state, proposal, () => edits.preview(state, proposal)),
    [state, proposal, edits])
  const showingPreview = !!(after && preview?.ok)
  const display = showingPreview && preview?.ok ? preview.state.deck.slides[page] : slide
  const onOverflow = useCallback((ids: string[]) => {
    setOverflow(prev => prev.length === ids.length && prev.every((id, i) => id === ids[i]) ? prev : [...ids])
  }, [])
  const overflowing = overflow.some(id => display.shapes.some(obj => obj.id === id))

  useEffect(() => { currentRevision.current = revision }, [revision])
  useEffect(() => {
    const revealPage = () => activeThumb.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    revealPage()
    window.addEventListener('resize', revealPage)
    return () => window.removeEventListener('resize', revealPage)
  }, [page, showPages])
  useEffect(() => {
    if (!notice || notice.error) return
    const timer = window.setTimeout(() => setNotice(undefined), 3500)
    return () => window.clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    if (review || document.activeElement === document.body) inspector.current?.focus()
  }, [review?.scope, selection, tab, thinking])
  useEffect(() => {
    if (focus) setFocus(0)
  }, [focus])
  useEffect(() => () => { requestId.current++; active.current?.abort() }, [])

  function fail(error: unknown) {
    setNotice({ text: errorMessage(error), error: true })
  }

  function stop() {
    active.current?.abort()
    active.current = null
    setProgress('')
    requestId.current++
    waiting.current = false
    setThinking(false)
  }

  function reset() {
    stop()
    setReview(undefined)
    setSelection([])
    setFocus(0)
    setInstruction('')
    setNotice(undefined)
  }

  function goTo(index: number) {
    if (review || index < 0 || index > last || index === page) return
    reset()
    setPage(index)
    setTab('ai')
  }

  function select(next: Selection[], ask = false) {
    if (review || next.some(t => t.slideId !== slide.id || !objectAt(state, t))) return
    if (JSON.stringify(next) !== JSON.stringify(selection)) {
      reset()
      setSelection(structuredClone(next))
    }
    if (ask) {
      setTab('ai')
      setFocus(n => n + 1)
    } else if (tab !== 'props') setTab('ai')
  }

  async function rewrite(includePage = false) {
    if (waiting.current || review || picker.blocked || photoHint || !instruction.trim()) return
    waiting.current = true
    const id = ++requestId.current
    setNotice(undefined)
    setReports([])
    setProgress('')
    try {
      if (agent && ports.ai.turn) {
        const controller = new AbortController()
        active.current = controller
        setThinking(true)
        setReceipt(undefined)
        const result = await editPage({
          turn: ports.ai.turn, signal: controller.signal, vision: !!picker.selected?.vision,
          choice: picker.choice,
          onReport(r) { if (id === requestId.current) setReports(prev => [...prev, r]) },
          progress(msg) { if (id === requestId.current) setProgress(msg) },
        }, { state, page, selection, instruction, imported: !!initial.original, edits,
          checkExport: !initial.original ? undefined : async proposal => {
            controller.signal.throwIfAborted()
            setProgress('检查原生写回')
            const candidate = edits.preview(state, proposal)
            if (!candidate.ok) throw Error(candidate.reason)
            await ports.pptx.exportPptx({ original: initial.original, deck: candidate.state.deck })
          },
        })
        if (id !== requestId.current || currentRevision.current !== state.revision) return
        setReview({ scope: result.scope, design: result, rows: [] })
        setAfter(true)
        return
      }
      const prepared = prepareRewrite(state, selection, instruction, includePage)
      setThinking(true)
      setReceipt(undefined)
      const changes = await ports.ai.rewrite(prepared.request, {
        choice: picker.choice,
        onReport(report) { if (id === requestId.current && waiting.current) setReceipt(report) },
      })
      if (id !== requestId.current) return
      setReview(startReview(prepared, changes))
      setAfter(true)
    } catch (e) {
      if (id === requestId.current) fail(e)
    } finally {
      if (id === requestId.current) { waiting.current = false; setThinking(false) }
    }
  }

  function updateReview(next?: Review) {
    setReview(next)
    setAfter(true)
    setNotice(next ? undefined : { text: '已拒绝待审建议。' })
  }

  function accept() {
    if (!review || !proposal || !preview?.ok) return
    const label = '第 ' + (page + 1) + ' 页 · ' + (review.design ? 'Agent 设计' : review.manual ? '修改文字' : 'AI 改写 ' + proposal.changes.length + ' 项')
    const result = evaluate(state, proposal, () => edits.apply(state, proposal, label))
    if (!result.ok) return fail(new Error(result.reason))
    const remaining = review.rows.filter(row => !row.checked)
    reset()
    setState(result.state)
    if (review.design) setSelection(afterDesign(state, result.state, selection))
    if (remaining.length) setReview({ scope: review.scope, rows: remaining })
    setNotice({ text: review.design ? '已应用本次设计，可撤销。' : '已应用 ' + proposal.changes.length + ' 项修改。' })
  }

  function applyResult(result: EditResult, text: string) {
    if (!result.ok) return fail(new Error(result.reason))
    reset()
    setState(result.state)
    setNotice({ text })
  }

  function modify(field: Field, value: FieldValues[Field]) {
    if (selection.length !== 1 || review) return
    try {
      const scope = authorize(state, selection, field)
      const changes = [{ grantId: scope.grants[0].id, value }]
      const photo = objectAt(state, selection[0])
      if (photo?.kind === 'readonly' && (field === 'w' || field === 'h') && typeof value === 'number') {
        const other = field === 'w' ? 'h' : 'w'
        const second = authorize(state, selection, other).grants[0]
        scope.grants.push(second)
        changes.push({ grantId: second.id, value: value * photo[other] / photo[field] })
      }
      const label = '第 ' + (page + 1) + ' 页 · 修改' + fieldNames[field]
      const result = edits.apply(state, { scope, changes }, label)
      if (!result.ok && result.code === 'mixed-format' && field === 'text' && typeof value === 'string') {
        const shape = objectAt(state, selection[0])
        if (shape?.kind !== 'text') return
        setAfter(true)
        setReview({ scope, manual: true, rows: [{
          grantId: scope.grants[0].id, before: selectionText(shape, selection[0]), value, checked: true,
        }] })
        return
      }
      applyResult(result, '已修改' + fieldNames[field] + '。')
      // Range offsets are invalid after replacing text. Whole-object controls can remain selected.
      if (!selection[0].range) setSelection(selection)
    } catch (e) { fail(e) }
  }

  function lock(item: Lock) {
    stop()
    setNotice(undefined)
    setState(toggleLock(state, item))
  }

  function restore(id: string, redo: boolean) {
    try {
      applyResult(redo ? edits.redo(state, id) : edits.undo(state, id), redo ? '已重做修改。' : '已撤销修改。')
    } catch (e) { fail(e) }
  }

  async function save(exit = false) {
    if (busy) return
    setBusy('save')
    setNotice(undefined)
    try {
      await ports.drafts.save({ ...initial, state, updatedAt: Date.now(), slideId: slide.id })
      setSavedAt(revision)
      if (exit && leave.current?.open && currentRevision.current === revision) onHome()
      else setNotice({ text: '已保存确认过的内容，可从首页「最近草稿」打开。' })
    } catch (e) {
      leave.current?.close()
      fail(e)
    } finally { setBusy(undefined) }
  }

  async function download() {
    if (busy || review) return
    setNotice(undefined)
    setBusy('download')
    try {
      const bytes = await ports.pptx.exportPptx({ deck, original: initial.original })
      const name = initial.title.replace(/\.pptx$/i, '').replace(/[\\/:*?"<>|]/g, '_')
      await ports.download(bytes, name + (initial.original ? '-修订版' : '') + '.pptx')
      setNotice({ text: '已提交 PPTX 下载请求。' })
    } catch (e) { fail(e) }
    finally { setBusy(undefined) }
  }

  function back() {
    if (dirty || review || thinking) leave.current?.showModal()
    else onHome()
  }

  return (
    <div className={s.editor} onKeyDown={e => {
      if (e.defaultPrevented || e.nativeEvent.isComposing || choosingColors || leave.current?.open) return
      const key = e.key.toLowerCase()
      if (!e.ctrlKey && !e.metaKey) {
        if (key === 'escape' && thinking) stop()
        return
      }
      if (key === 's') { e.preventDefault(); void save(); return }
      if (key === 'k') {
        e.preventDefault()
        if (!review && !thinking && selection.length) select(selection, true)
        return
      }
      if ((e.target as HTMLElement).closest('textarea,input,select,[contenteditable="true"]')) return
      if (key === 'z' || key === 'y') {
        e.preventDefault()
        const entry = key === 'y' || e.shiftKey ? redo : undo
        if (entry && !review) restore(entry.id, entry.undone)
      }
    }}>
      <header className={s.toolbar}>
        <button className={s.icon} aria-label="返回首页" title="返回首页" disabled={!!busy} onClick={back}><ArrowLeft /></button>
        <span className={s.logo}><Layers size={19} /></span>
        <div className={s.doc}>
          <strong title={initial.title}>{initial.title}</strong>
          <small>{dirty ? '未保存' : '已保存至最近草稿'}</small>
        </div>
        <button className={s.icon} aria-label="撤销" title="撤销 Ctrl+Z" disabled={!undo || !!review}
          onClick={() => undo && restore(undo.id, false)}><Undo2 /></button>
        <button className={s.icon} aria-label="重做" title="重做 Ctrl+Y" disabled={!redo || !!review}
          onClick={() => redo && restore(redo.id, true)}><Redo2 /></button>
        <button className={s.icon} aria-label="修改记录" title="修改记录" disabled={!!review || thinking}
          aria-pressed={tab === 'history'} onClick={() => setTab(tab === 'history' ? 'ai' : 'history')}><History /></button>
        <span className={s.divider} />
        <button className={s.outline} title="保存草稿 Ctrl+S" aria-label="保存草稿" disabled={!!busy} onClick={() => save()}>
          <Save /><span>{busy === 'save' ? '保存中…' : '保存草稿'}</span>
        </button>
        <button className={s.primary} disabled={!!busy || !!review} onClick={download} aria-label="导出 PPTX"
          title={review ? '请先完成审阅' : '另存 PPTX'}>
          <Download /><span>{busy === 'download' ? '导出中…' : '导出 PPTX'}</span>
        </button>
      </header>

      <div className={s.workspace} data-pages={showPages}>
        {showPages && <nav aria-label="幻灯片" className={s.pages}>
          <div className={s.listHead}><h3>幻灯片</h3><small>{deck.slides.length}</small></div>
          <div className={s.thumbList}>
            {deck.slides.map((item, i) => <button key={item.id} aria-label={'第 ' + (i + 1) + ' 页'}
              ref={i === page ? activeThumb : undefined} aria-current={i === page ? 'page' : undefined}
              disabled={!!review} onClick={() => goTo(i)}>
              <small>{i + 1}</small>
              <div className={s.thumb} style={{ aspectRatio: deck.width / deck.height }}>
                <Thumbnail slide={item} width={deck.width} height={deck.height} />
              </div>
            </button>)}
          </div>
        </nav>}
        <div className={s.center}>
          <div className={s.tools}>
            <button className={s.icon} title="切换页面列表" aria-label="切换页面列表"
              aria-pressed={showPages} onClick={() => setShowPages(!showPages)}><PanelLeft /></button>
            {canRewrite && <button className={s.primary} title="Ctrl/⌘ + K" onClick={() => select(selection, true)}>
              <Sparkles />{selection.length > 1 ? '改写 ' + selection.length + ' 处选区'
                : selection[0].range ? '改写所选文字' : '改写整个文本框'}
            </button>}
            {deck.theme && !initial.original && edits.recolor && !review && !selection.length &&
              <button className={s.outline} disabled={!!busy || thinking}
                title="预览整份文稿的新配色，不改文字和位置" onClick={() => setChoosingColors(true)}>
                <i className={colors.dot} style={{ background: palette(deck.theme).accent }} />整稿配色
              </button>}
            {review ? <div className={s.switch} aria-label="对照" role="group">
              <button aria-pressed={!showingPreview} onClick={() => setAfter(false)}>修改前</button>
              <button disabled={!preview?.ok} aria-pressed={showingPreview} onClick={() => setAfter(true)}>预览修改</button>
            </div> : <button className={s.ghost} disabled={thinking} onClick={() => setTab('info')}>
              <Info />文稿详情{deck.warnings.length > 0 && ' (' + deck.warnings.length + ')'}
            </button>}
          </div>
          <div className={s.stage}>
            <div className={s.frame} inert={!!review}
              style={{ aspectRatio: deck.width / deck.height, width: 'min(100cqw, ' + (100 * deck.width / deck.height) + 'cqh)' }}>
              <SlideCanvas externalToolbar width={deck.width} height={deck.height} slide={display}
                selection={review ? [] : selection} locks={state.locks} onSelect={select}
                onRequestAI={next => select(next, true)} onOverflow={onOverflow} />
            </div>
          </div>
          <div className={s.foot}>
            <button aria-label="上一页" disabled={!!review || page === 0} onClick={() => goTo(page - 1)}><ChevronLeft /></button>
            <span>{page + 1} / {deck.slides.length}</span>
            <button aria-label="下一页" disabled={!!review || page === last} onClick={() => goTo(page + 1)}><ChevronRight /></button>
          </div>
          {overflowing && <div role="alert" className={s.warning}>本页文字可能溢出，请精简内容或单独调整字号。</div>}
        </div>
        <aside ref={inspector} tabIndex={-1} className={s.inspector} aria-label="编辑与审阅">
          {review ? <ReviewPane report={receipt} reports={reports} state={state} review={review} update={updateReview} apply={accept}
            mixed={!!(preview && !preview.ok && preview.code === 'mixed-format')}
            reason={preview && !preview.ok ? preview.reason : undefined}
            recheck={() => { try { updateReview(reconfirm(state, review)) } catch (e) { fail(e) } }} />
            : <Inspector {...{ state, slide, selection, tab, setTab, focus, thinking, instruction, picker, generation, receipt, photoReceipt,
              agent, setAgent, progress, reports, photoHint,
              setInstruction, select, lock, modify, rewrite, stop, restore }} />}
        </aside>
      </div>

      {notice && <div role={notice.error ? 'alert' : 'status'} className={s.notice} data-error={!!notice.error}>
        {notice.error && <CircleAlert />}{notice.text}
        <button aria-label="关闭提示" onClick={() => setNotice(undefined)}><X /></button>
      </div>}
      {choosingColors && edits.recolor && <ColorDialog state={state} page={page} Thumbnail={Thumbnail}
        recolor={edits.recolor} close={() => setChoosingColors(false)}
        apply={next => {
          setChoosingColors(false)
          applyResult({ ok: true, state: next }, '已更新整稿配色，可撤销。')
        }} />}
      <dialog ref={leave} className={s.dialog} aria-label="离开工作台"
        onCancel={e => { if (busy) e.preventDefault() }}>
        <h2>返回首页？</h2>
        <p>{dirty && '文稿有未保存的修改。'}草稿只保留已确认内容，离开后未确认的建议和请求将被丢弃。</p>
        <div className={s.inline}>
          <button className={s.outline} disabled={!!busy} onClick={() => leave.current?.close()}>继续编辑</button>
          <button className={s.ghost} disabled={!!busy} onClick={onHome}>直接离开</button>
          <button className={s.primary} disabled={!!busy} onClick={() => save(true)}>保存并返回</button>
        </div>
      </dialog>
    </div>
  )
}
