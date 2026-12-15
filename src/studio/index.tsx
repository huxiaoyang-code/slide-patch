import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, ChevronRight, Clock3, FileUp, Layers, LoaderCircle,
  MonitorPlay, Presentation, Sparkles, X,
} from 'lucide-react'
import type { Draft, DraftInfo, Plan, StudioProps, ThemeId } from '../contracts'
import { Editor } from './Editor'
import { errorMessage, newDraft } from './review'
import s from './studio.module.css'

type DocumentSession = {
  draft: Draft
  saved?: boolean
  generated?: { plan: Plan; theme: ThemeId }
}

// Switching projects unmounts all pending selection, request and review state together.
export function Studio(ports: StudioProps) {
  const [session, setSession] = useState<DocumentSession>()
  // Only fresh, unsaved plans can be laid out again. A new session drops all old grants.
  function changeTheme(theme: ThemeId) {
    if (!session?.generated) return
    const { plan } = session.generated
    const draft = newDraft({ deck: ports.layout.layout(plan, theme) })
    setSession({ draft, generated: { plan, theme } })
  }

  return (
    <div className={s.studio} lang="zh-CN">
      {session
        ? <Editor key={session.draft.id} ports={ports} initial={session.draft} saved={!!session.saved}
          theme={session.generated?.theme} changeTheme={changeTheme} onHome={() => setSession(undefined)} />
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
  const [material, setMaterial] = useState('')
  const [audience, setAudience] = useState('')
  const [pageCount, setPageCount] = useState(6)
  const [theme, setTheme] = useState<ThemeId>('light')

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

  function generate() {
    const request = { material: material.trim(), audience: audience.trim(), pageCount }
    void run('正在生成演示文稿', async () => {
      const plan = await ports.ai.generate(request)
      return { draft: newDraft({ deck: ports.layout.layout(plan, theme) }), generated: { plan, theme } }
    })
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
      <div className={s.homeBody}>
        {creating ? <form className={s.create} onSubmit={e => { e.preventDefault(); generate() }}>
          <button type="button" className={s.ghost} disabled={!!busy}
            onClick={() => { setCreating(false); setError('') }}><ArrowLeft />返回首页</button>
          <h1>AI 新建演示文稿</h1>
          <fieldset disabled={!!busy}>
            <label>主题或材料
              <textarea autoFocus required rows={6} placeholder="描述你想讲的内容，或粘贴已有的提纲和数据…"
                value={material} onChange={e => setMaterial(e.target.value)} />
            </label>
            <div className={s.formRow}>
              <label>听众<input required value={audience} placeholder="例如，区域负责人"
                onChange={e => setAudience(e.target.value)} /></label>
              <label>页数<select value={pageCount} onChange={e => setPageCount(+e.target.value)}>
                {[5, 6, 7, 8, 9, 10].map(n => <option key={n} value={n}>{n} 页</option>)}
              </select></label>
            </div>
            <div role="group" aria-label="主题" className={s.themes}>
              {(['light', 'dark'] as const).map(id =>
                <button key={id} type="button" aria-pressed={theme === id} onClick={() => setTheme(id)}>
                  <span className={id === 'dark' ? s.dark : s.light}>Aa</span>
                  {id === 'light' ? '浅色主题' : '深色主题'}
                </button>)}
            </div>
            <button className={s.primary} disabled={!material.trim() || !audience.trim()}>
              <Sparkles />生成 {pageCount} 页演示文稿
            </button>
          </fieldset>
        </form> : <>
          <h1>开始一份演示文稿</h1>
          <div className={s.actions}>
            <button className={s.new} disabled={!!busy} onClick={() => { setCreating(true); setError('') }}>
              <Sparkles /><strong>AI 新建</strong>
              <span>从一个主题或一段材料开始</span><ArrowRight />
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
        {error && <p role="alert" className={s.error}>{error}</p>}
        {busy && <div className={s.loading} role="status">
          <LoaderCircle className={s.spin} />{busy}…
          <button className={s.ghost} onClick={() => { pending.current++; working.current = false; setBusy('') }}><X />停止等待</button>
        </div>}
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
