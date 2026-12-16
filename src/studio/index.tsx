import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight, ChevronRight, Clock3, FileUp, Layers, LoaderCircle,
  MonitorPlay, Presentation, Sparkles, X,
} from 'lucide-react'
import type { Draft, DraftInfo, GenerateRequest, ModelReport, Plan, StudioProps, ThemeId } from '../contracts'
import { illustratedDeck, type Placement } from '../photos/planner'
import { autoIllustratedDeck } from '../photos/auto'
import { needsHistory } from '../ai/requirements'
import { CreatePanel } from './CreatePanel'
import { GenerationPause } from '../ai/batches'
import { GenerationReview, type Checkpoint } from './GenerationReview'
import { ModelReceipt } from './ModelReceipt'
import { useModel } from './ModelPicker'
import { Editor } from './Editor'
import { designDeck } from '../agent/generate'
import { errorMessage, newDraft } from './review'
import s from './studio.module.css'

type DocumentSession = {
  draft: Draft
  saved?: boolean
  generation?: ModelReport[]
  photoReceipt?: string
}

// Switching projects unmounts all pending selection, request and review state together.
export function Studio(ports: StudioProps) {
  const [session, setSession] = useState<DocumentSession>()
  return (
    <div className={s.studio} lang="zh-CN">
      {session
        ? <Editor key={session.draft.id} ports={ports} initial={session.draft} saved={!!session.saved} generation={session.generation}
          photoReceipt={session.photoReceipt} onHome={() => setSession(undefined)} />
        : <Home ports={ports} open={setSession} />}
    </div>
  )
}

function Home({ ports, open }: { ports: StudioProps; open(session: DocumentSession): void }) {
  const [recent, setRecent] = useState<DraftInfo[]>()
  const [listError, setListError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const pending = useRef(0)
  const working = useRef(false)
  const file = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [creating, setCreating] = useState(false)
  const picker = useModel(creating ? ports.ai.models : undefined, 'generate')
  const [reports, setReports] = useState<ModelReport[]>([])
  const [design, setDesign] = useState<boolean>()
  const agent = ports.ai.turn && (design ?? !!picker.models?.length)
  const feedback = useRef<HTMLDivElement>(null)
  const [checkpoint, setCheckpoint] = useState<Checkpoint>()
  const controller = useRef<AbortController | null>(null)

  useEffect(() => () => controller.current?.abort(), [])

  useEffect(() => {
    if (creating && (busy || error || checkpoint)) feedback.current?.scrollIntoView({ block: 'nearest' })
  }, [creating, busy, error, checkpoint])

  useEffect(() => {
    let active = true
    setListError('')
    void ports.drafts.list().then(items => {
      if (active) setRecent([...items].sort((a, b) => b.updatedAt - a.updatedAt))
    }).catch(e => { if (active) setListError(errorMessage(e)) })
    return () => { active = false }
  }, [ports.drafts, refresh])

  async function run(label: string, work: () => Promise<DocumentSession>) {
    if (working.current) return
    working.current = true
    const id = ++pending.current
    setBusy(label)
    setError('')
    try {
      const session = await work()
      if (id !== pending.current) return
      if (!session.draft.state.deck.slides.length) throw new Error('文稿中没有可显示的幻灯片。')
      open(session)
    } catch (e) {
      if (id === pending.current) setError(errorMessage(e))
    } finally {
      if (id === pending.current) { working.current = false; setBusy('') }
    }
  }

  function importFile(input?: File) {
    if (!input || busy) return
    if (!/\.pptx$/i.test(input.name)) return setError('请选择未加密的 .pptx 文件。')
    if (input.size > 64 * 1024 * 1024) return setError('文稿超过 64 MiB，请压缩后再导入。')
    void run('正在导入文稿', async () => {
      const bytes = new Uint8Array(await input.arrayBuffer())
      const project = await ports.pptx.openPptx(bytes)
      return { draft: newDraft({ deck: project.deck, original: project.original ?? bytes }) }
    })
  }

  function generate(request: GenerateRequest, theme: ThemeId, photos: Placement[], resume?: Plan, selected?: Plan) {
    if (picker.blocked && !selected) return
    void run(request.sources ? '正在分析所选资料并生成演示文稿' : '正在生成演示文稿', async () => {
      const current = new AbortController()
      const receipts = resume || selected ? [...reports] : []
      if (!resume && !selected) setReports([])
      controller.current = current
      try {
        const progress = (message: string) => { if (!current.signal.aborted) setBusy(message) }
        const plan = selected ?? await ports.ai.generate(request, {
          signal: current.signal, resume, choice: picker.choice, design: agent, onStage: progress,
          onReport(report) {
            if (controller.current !== current) return
            receipts.push(report)
            setReports([...receipts])
          },
          onProgress(first, last, completed) {
            if (current.signal.aborted) return
            if (completed) setCheckpoint({ request, theme, photos, plan: completed })
            const range = first === last ? first : first + '–' + last
            setBusy('正在生成第 ' + range + ' 页，共 ' + request.pageCount + ' 页')
          },
        })
        current.signal.throwIfAborted()
        const costs: (number | undefined)[] = []
        const deck = request.autoPhotos ? await autoIllustratedDeck({
          layout: ports.layout, plan, theme, photos, material: request.material,
          port: ports.photos, signal: current.signal, publicBriefOnly: !!request.sources,
          progress, onUsage({ cost }) { costs.push(cost) },
        }) : illustratedDeck(ports.layout, plan, theme, photos)
        current.signal.throwIfAborted()
        const known = costs.filter((n): n is number => n !== undefined)
        const price = Number(known.reduce((a, b) => a + b, 0).toFixed(4))
        const photoReceipt = costs.length ? '联网配图 · ' + (!known.length ? '用量未知'
          : (known.length === costs.length ? '' : '已知 ') + price + ' CU') : undefined
        if (needsHistory(plan, request.material)) deck.warnings.push(request.sources
          ? '未能确认历史介绍，请检查所选资料是否包含相关史实。' : '未能确认正文中的具体历史介绍，请检查文稿或补充史料。')
        const draft = newDraft({ deck })
        if (agent && ports.ai.turn) {
          if (picker.blocked) {
            draft.state.deck.warnings.push('当前模型不可用，已保留基础排版。')
          } else {
            draft.state.deck = await designDeck({
              turn: ports.ai.turn, choice: picker.choice, vision: !!picker.selected?.vision,
              signal: current.signal,
              onReport(report) {
                if (controller.current !== current) return
                receipts.push(report)
                setReports([...receipts])
              },
              progress,
            }, draft.state.deck, plan, request)
          }
        }
        current.signal.throwIfAborted()
        return { draft, generation: receipts, photoReceipt }
      } catch (e) {
        if (!current.signal.aborted && e instanceof GenerationPause) {
          setCheckpoint({ request, theme, photos, plan: e.plan })
        }
        throw e
      } finally {
        if (controller.current === current) controller.current = null
      }
    })
  }

  function stop() {
    pending.current++
    working.current = false
    if (controller.current) {
      controller.current.abort()
      controller.current = null
      setError('已停止等待，后续批次不会发送。已发出的请求仍可能计费。')
    }
    setBusy('')
  }

  return (
    <div className={s.lobby}
      onDragOver={e => { e.preventDefault(); if (!busy && !creating) setDragging(true) }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false) }}
      onDrop={e => {
        e.preventDefault()
        setDragging(false)
        if (!creating) importFile(e.dataTransfer.files[0])
      }}>
      <header className={s.homeHeader}>
        <span className={s.logo}><Layers size={22} /></span>SlidePatch
      </header>
      <div className={creating ? s.createBody : s.homeBody}>
        {creating ? <CreatePanel port={ports.photos} picker={checkpoint ? undefined : picker} busy={!!busy || !!checkpoint} generate={generate}
          agent={agent} setAgent={setDesign}
          back={() => { setCreating(false); setError(''); setReports([]) }} /> : <>
          <h1>开始一份演示文稿</h1>
          <div className={s.actions}>
            <button className={s.new} disabled={!!busy} onClick={() => { setCreating(true); setError('') }}>
              <Sparkles /><strong>AI 新建</strong>
              <span>输入主题，或选择资料文件夹</span><ArrowRight />
              <i className={s.paper} aria-hidden="true"><i /><i /><i /></i>
            </button>
            <button className={s.import} disabled={!!busy} onClick={() => file.current?.click()}>
              <FileUp /><strong>导入 PPTX</strong>
              <span>点击选择或拖入文件，保留原件</span><ArrowRight />
            </button>
            <input hidden ref={file} type="file" accept=".pptx" aria-label="选择 PPTX 文件"
              onChange={e => { importFile(e.target.files?.[0]); e.target.value = '' }} />
          </div>
          <button className={s.example} disabled={!!busy} onClick={() => run('正在打开示例', async () => ({ draft: newDraft(ports.example()) }))}>
            <MonitorPlay /><strong>试用示例</strong><span>选中一句话，体验 AI 局部改写</span><ChevronRight />
          </button>
        </>}
        <div ref={feedback}>
          {creating && <ModelReceipt reports={reports} label="新建" />}
          {error && <p role={checkpoint ? 'status' : 'alert'} className={checkpoint ? s.warning : s.error}>{error}</p>}
          {!busy && checkpoint && <GenerationReview checkpoint={checkpoint} picker={picker} agent={agent}
            resume={() => generate(checkpoint.request, checkpoint.theme, checkpoint.photos, checkpoint.plan)}
            open={plan => generate(checkpoint.request, checkpoint.theme, checkpoint.photos, undefined, plan)}
            reset={() => { setCheckpoint(undefined); setError(''); setReports([]) }} />}
          {busy && <div className={s.loading} role="status">
            <LoaderCircle className={s.spin} />{busy.split('\n')[0]}…
            <button className={s.ghost} onClick={stop}><X />停止等待</button>
          </div>}
          {busy.includes('\n') && <p className={s.warning} role="status">正在修正 · {busy.split('\n')[1]}</p>}
        </div>
        {!creating && <section className={s.recent}>
          <h2><Clock3 />最近草稿</h2>
          <small>仅保存在当前浏览器，清除网站数据会删除草稿。</small>
          {listError ? <div className={s.error} role="alert">{listError}
            <button className={s.ghost} onClick={() => setRefresh(r => r + 1)}>重新加载</button>
          </div> : !recent ? <p role="status">正在读取草稿…</p> : recent.length === 0
            ? <p>还没有草稿。保存后，可以在这里继续编辑。</p>
            : recent.map(item => <button key={item.id} disabled={!!busy}
              onClick={() => run('正在读取草稿', async () => ({ draft: await ports.drafts.load(item.id), saved: true }))}>
              <Presentation /><span>{item.title}</span>
              <time>{new Date(item.updatedAt).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })}</time>
              <ChevronRight />
            </button>)}
        </section>}
      </div>
      {dragging && <div className={s.drop}><FileUp />松开以导入 PPTX</div>}
    </div>
  )
}
