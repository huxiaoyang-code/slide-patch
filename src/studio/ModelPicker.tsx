import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, Cpu, RefreshCw, Search, Sparkles, X } from 'lucide-react'
import { known, priceHint, type ModelInfo, type ModelTask, type StudioAI } from './models'
import s from './studio.module.css'
import m from './models.module.css'

const key = (task: ModelTask) => 'slide-patch:preferred-model:' + task

function read(task: ModelTask) {
  try { return localStorage.getItem(key(task)) ?? '' }
  catch { return '' }
}

export function useModelChoice(ai: StudioAI, task: ModelTask, active = true) {
  const available = active && !!ai.listModels
  const [remembered, setRemembered] = useState(() => available ? read(task) : '')
  const [id, setId] = useState(remembered)
  const [list, setList] = useState<ModelInfo[]>([])
  const [status, setStatus] = useState<'loading' | 'failed' | 'ready'>('loading')
  const [refresh, setRefresh] = useState(0)
  const [warning, setWarning] = useState('')

  useEffect(() => {
    const saved = available ? read(task) : ''
    setId(saved)
    setRemembered(saved)
    setWarning('')
  }, [task, available])

  useEffect(() => {
    if (!available) return
    let live = true
    setStatus('loading')
    setList([])
    void Promise.resolve().then(() => ai.listModels!(task)).then(items => {
      if (!live) return
      const byId = new Map<string, ModelInfo>()
      for (const item of items) {
        if (item?.id?.trim() && item.name?.trim()) byId.set(item.id, item)
      }
      const counts = new Map<string, number>()
      for (const item of byId.values()) counts.set(item.name, (counts.get(item.name) ?? 0) + 1)
      setList([...byId.values()].map(item => counts.get(item.name) === 1
        ? item : { ...item, name: item.name + '（' + item.id + '）' }))
      setStatus('ready')
    }).catch(() => { if (live) setStatus('failed') })
    return () => { live = false }
  }, [ai, task, available, refresh])

  if (!available) return
  const selected = list.find(item => item.id === id)
  const blocked = !id ? undefined : status === 'loading' ? '正在核对已选模型…'
    : status === 'failed' ? '无法核对已选模型，请刷新目录或改用自动选择。'
    : !selected ? '已选模型不在当前目录中，请重新选择。' : selected.unavailable

  function apply(next: string, remember: boolean) {
    setId(next)
    setWarning('')
    // A temporary override leaves a different saved preference intact.
    if (!remember && next !== remembered) return
    const save = remember ? next : ''
    if (save === remembered) return
    try {
      if (save) localStorage.setItem(key(task), save)
      else localStorage.removeItem(key(task))
      setRemembered(save)
    } catch {
      setWarning('浏览器无法更新偏好，当前选择仍可使用。')
    }
  }
  return { id, task, selected, remembered, list, status, blocked, warning, apply, reload: () => setRefresh(n => n + 1) }
}

export type Choice = ReturnType<typeof useModelChoice>

function capabilityText(model: ModelInfo) {
  const c = model.capabilities
  const labels: string[] = []
  if (c?.structuredOutput) labels.push('支持按指定格式输出')
  if (c?.structuredOutput === false) labels.push('不支持结构化输出')
  if (c?.contextTokens && c.contextTokens >= 65536) labels.push('长上下文')
  return labels.join(' · ') || '能力信息有限'
}

function Details({ model }: { model: ModelInfo }) {
  const c = model.capabilities
  const p = model.pricing
  const rate = (value?: number) => known(value) ? value + ' 额度' : '未知'
  const capacity = (value?: number) => known(value) ? value.toLocaleString('zh-CN') + ' token' : '未知'
  return <div className={m.facts}>
    <span>模型 ID　<bdi>{model.id}</bdi></span>
    <span>上下文上限 {capacity(c?.contextTokens)} · 输出上限 {capacity(c?.maxOutputTokens)}</span>
    <span>结构化输出　{c?.structuredOutput == null ? '未知' : c.structuredOutput ? '支持' : '不支持'}</span>
    <span>{p?.unit?.trim()
      ? p.unit + '　输入 ' + rate(p.input) + ' · 输出 ' + rate(p.output)
      : '价格未知'}</span>
  </div>
}

type Props = { choice: NonNullable<Choice>; disabled?: boolean }
export function ModelPicker({ choice, disabled }: Props) {
  const { task, id, list, selected, remembered, status } = choice
  const modal = useRef<HTMLDialogElement>(null)
  const radio = useId()
  const [candidate, setCandidate] = useState('')
  const [visible, setVisible] = useState(false)
  const [optIn, setOptIn] = useState<boolean>()
  const remember = optIn ?? (!!candidate && remembered === candidate)
  const [search, setSearch] = useState('')
  const [details, setDetails] = useState(false)
  const action = task === 'generate' ? '新建' : '改写'
  const title = id ? selected?.name ?? id : '自动选择'
  const query = search.trim().toLocaleLowerCase()
  const results = visible ? list.filter(item => (item.name + ' ' + item.id).toLocaleLowerCase().includes(query)) : []
  const pending = list.find(item => item.id === candidate)
  const savedName = list.find(item => item.id === remembered)?.name ?? remembered
  const allowed = !candidate || (!!pending && !pending.unavailable)
  function open() {
    setCandidate(id)
    setOptIn(undefined)
    setSearch('')
    setDetails(false)
    setVisible(true)
  }

  useEffect(() => {
    if (!visible) return
    modal.current?.showModal()
    modal.current?.querySelector<HTMLInputElement>('input[type=search]')?.focus()
    modal.current?.querySelector('input:checked')?.scrollIntoView({ block: 'nearest' })
  }, [visible])

  return <div className={m.picker}>
    <button type="button" className={m.trigger} disabled={disabled} onClick={open}
      aria-label={action + '模型，' + title} aria-haspopup="dialog">
      <Cpu /><span>AI 模型</span>
      <b title={title}><bdi>{title}</bdi></b>
      {!id ? <small>按用量计费</small> : selected && !choice.blocked && <small>{priceHint(selected, list)}</small>}
      <ChevronDown />
    </button>
    {choice.blocked && <small className={m.issue} role="status">{choice.blocked}</small>}
    {choice.warning && <small className={m.issue} role="status">{choice.warning}</small>}
    <dialog ref={modal} onClose={() => setVisible(false)} aria-label={'选择' + action + '模型'} className={m.dialog}
      onKeyDown={e => {
        // The trigger lives in a billable form. Searching must never submit it.
        e.stopPropagation()
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement && !e.nativeEvent.isComposing)
          e.preventDefault()
      }}>
      <div className={m.top}>
        <h2>选择{action}模型</h2>
        <button className={s.icon} type="button" aria-label="关闭模型选择" onClick={() => modal.current?.close()}><X /></button>
      </div>
      <div className={m.body}>
        <label className={m.row} data-active={!candidate}>
          <input type="radio" name={radio} checked={!candidate} onChange={() => setCandidate('')} />
          <span><strong><Sparkles size={15} />自动选择</strong>
            <small>由 Anna 根据偏好和任务选择模型</small></span>
          <em>推荐</em>
        </label>
        <div className={m.line}>
          <h3>手动选择</h3>
          <button type="button" className={s.ghost} aria-pressed={details} onClick={() => setDetails(v => !v)}>
            {details ? '收起详情' : '能力与单价'}<ChevronDown />
          </button>
        </div>
        <div className={m.line}>
          <label className={m.search}><Search size={16} />
            <input type="search" aria-label="搜索模型" placeholder="搜索模型名称或 ID"
              value={search} onChange={e => setSearch(e.target.value)} />
          </label>
          <button type="button" className={s.icon} onClick={choice.reload} disabled={status === 'loading'}
            aria-label="刷新模型目录" title="刷新模型目录"><RefreshCw /></button>
        </div>
        {pending && !results.includes(pending) && visible &&
          <p className={m.tip} role="status">当前已选「{pending.name}」，不在搜索结果中。</p>}
        <div className={m.options}>
          {status === 'loading' ? <p role="status">正在读取模型目录…</p>
            : status === 'failed' ? <p role="status">无法读取目录。可刷新重试或使用自动选择。</p>
            : !results.length ? <p role="status">{list.length ? '没有匹配的模型，请更换关键词。' : '暂无可手动选择的模型。'}</p>
            : results.map(item => <label key={item.id} className={m.row} data-active={candidate === item.id}
              data-unavailable={!!item.unavailable}>
              <input type="radio" name={radio} checked={candidate === item.id} disabled={!!item.unavailable}
                onChange={() => setCandidate(item.id)} />
              <span><strong><bdi>{item.name}</bdi>{item.preferred && <em>Anna 偏好</em>}</strong>
                <small>{item.unavailable || capabilityText(item)}</small></span>
              {!item.unavailable && <small>{priceHint(item, list)}</small>}
              {details && <Details model={item} />}
            </label>)}
        </div>
        <p className={m.tip}>仅比较相同计价单位的可用模型。实际模型和额度以 Anna 回执为准。</p>
      </div>
      <div className={m.bottom}>
        <div>
          <label><input type="checkbox" checked={remember} onChange={e => setOptIn(e.target.checked)} />
            记住我的{action}选择</label>
          <small>{remember && candidate ? '仅保存在此浏览器，不影响其他任务。'
            : !remember && remembered && candidate !== remembered ? '下次仍用 ' + savedName
              : '下次默认自动选择。'}</small>
        </div>
        <button type="button" className={s.primary} disabled={!allowed} onClick={() => {
          choice.apply(candidate, remember)
          modal.current?.close()
        }}>确认选择</button>
      </div>
    </dialog>
  </div>
}
