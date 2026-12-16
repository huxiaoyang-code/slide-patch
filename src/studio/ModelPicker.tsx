import { useEffect, useId, useRef, useState } from 'react'
import { Check, RefreshCw, Search, X } from 'lucide-react'
import type { ModelChoice, ModelDirectory, ModelInfo, ModelScene, ThinkingMode } from '../contracts'
import { chosenModel, defaultChoice, sceneModels, thinkingModes } from '../ai/models'
import { modelCatalog, priceHint } from './models'
import m from './models.module.css'

export const thinkingLabels: Record<ThinkingMode, string> = {
  default: '默认', off: '关闭', low: '低', medium: '中', high: '高',
}

export function useModel(directory: ModelDirectory | undefined, scene: ModelScene) {
  const [models, setModels] = useState<ModelInfo[]>()
  const [choice, setChoice] = useState<ModelChoice>(defaultChoice)
  const [refresh, setRefresh] = useState(0)
  const [warning, setWarning] = useState('')
  const version = useRef(0)
  useEffect(() => {
    if (!directory) return
    let active = true
    setModels(undefined)
    void Promise.all([
      directory.list(refresh > 0).catch(() => []),
      directory.load(scene).catch(() => undefined),
    ]).then(([entries, saved]) => {
      if (!active) return
      setModels(sceneModels(entries, scene))
      setChoice(saved ?? defaultChoice)
      if (!saved) setWarning('未能读取上次设置，请确认本次选择。')
    })
    return () => { active = false }
  }, [directory, scene, refresh])

  function change(next: ModelChoice) {
    setChoice(next)
    setWarning('')
    const id = ++version.current
    void directory?.save(scene, next).catch(() => {
      if (id === version.current) setWarning('设置仅在本次打开期间有效。')
    })
  }

  const selected = chosenModel(models ?? [], choice.modelName)
  const modes = thinkingModes(selected)
  const missing = !!models && !!choice.modelName && !selected
  const incompatible = !modes.includes(choice.thinking)
  const needsVision = scene === 'vision' && !selected?.vision
  const blocked = !!directory && (!models || missing || incompatible || needsVision)
  return {
    directory, choice, models, modes, selected, missing, incompatible, needsVision, blocked, warning,
    updateModel(modelName: string) {
      const allowed = thinkingModes(chosenModel(models ?? [], modelName))
      change({ modelName, thinking: allowed.includes(choice.thinking) ? choice.thinking : 'default' })
    },
    updateMode(thinking: ThinkingMode) { change({ modelName: choice.modelName, thinking }) },
    reload() { setRefresh(n => n + 1) },
  }
}
export type Picker = ReturnType<typeof useModel>

function modelLabel(model: ModelInfo) {
  return [model.displayName, model.isUserPreferred && 'Anna 偏好', model.vision && '视觉',
    model.thinking?.supported && '推理', model.costMultiplier !== undefined && '×' + model.costMultiplier,
  ].filter(Boolean).join(' · ')
}

function modelDetail(model: ModelInfo) {
  return [
    model.contextLength && '上下文 ' + model.contextLength + ' Token',
    model.maxOutputTokens && '最多输出 ' + model.maxOutputTokens + ' Token',
    model.structured !== undefined && (model.structured ? '支持' : '不支持') + '结构化输出',
    model.vision !== undefined && (model.vision ? '支持' : '不支持') + '图片理解',
  ].filter(Boolean).join(' · ')
}

export function ModelPicker({ picker, disabled }: { picker: Picker; disabled: boolean }) {
  const [search, setSearch] = useState<string>()
  const [family, setFamily] = useState('')
  const chooser = useRef<HTMLSelectElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const panel = useId()
  if (!picker.directory) return null
  const { choice, models, selected, modes, missing, incompatible, warning, needsVision } = picker
  const { families, groups, matches } = modelCatalog(models ?? [], search, family)
  const labels = new Map<string, number>()
  for (const model of models ?? []) labels.set(model.displayName, (labels.get(model.displayName) ?? 0) + 1)
  const busy = disabled || !models
  const label = (model: ModelInfo) => modelLabel(model) +
    (labels.get(model.displayName)! > 1 ? '（' + model.modelName + '）' : '')
  function close() {
    setSearch(undefined)
    setFamily('')
    chooser.current?.focus({ preventScroll: true })
  }
  function choose(modelName: string) {
    picker.updateModel(modelName)
    close()
  }
  return <div className={m.picker}>
    <div className={m.row}>
      <label>首选模型
        <select ref={chooser} className={m.model} aria-label="首选模型" disabled={busy} value={choice.modelName}
          title={selected && modelLabel(selected) + ' · ' + selected.modelName}
          onChange={event => choose(event.target.value)}>
          <option value="">{models ? '跟随 Anna 默认模型' : '读取模型中…'}</option>
          {missing && <option disabled value={choice.modelName}>{choice.modelName}（不可用）</option>}
          {choice.modelName && selected && !matches.includes(selected) &&
            <option value={choice.modelName}>{label(selected)}</option>}
          {groups.map(group => <optgroup label={group.name} key={group.name}>
            {group.models.map(model => <option key={model.modelName} value={model.modelName}>
              {label(model)}
            </option>)}
          </optgroup>)}
        </select>
      </label>
      <label>思考强度
        <select aria-label="思考强度" disabled={busy || (!incompatible && modes.length === 1)}
          value={choice.thinking} onChange={e => picker.updateMode(e.target.value as ThinkingMode)}>
          {incompatible && <option disabled value={choice.thinking}>不可用</option>}
          {modes.map(mode => <option value={mode} key={mode}>{thinkingLabels[mode]}</option>)}
        </select>
      </label>
    </div>
    <div className={m.options}>
      <details>
        <summary>模型与计费</summary>
        {selected && <>
          <bdi>{selected.modelName} · {priceHint(selected, models ?? [])}</bdi>
          <div>{modelDetail(selected)}</div>
          <div>每百万 Token 输入 {selected.inputCU ?? '未知'} CU，输出 {selected.outputCU ?? '未知'} CU
            {selected.costMultiplier !== undefined && '，倍率 ×' + selected.costMultiplier}。</div>
        </>}
        按实际调用扣费。思考可能增加用量并占用正文输出额度。
      </details>
      {!!models?.length && <button type="button" className={m.find} disabled={disabled} aria-label="搜索模型"
        aria-expanded={search !== undefined} aria-controls={search !== undefined ? panel : undefined}
        onClick={() => search === undefined ? setSearch('') : close()}>
        {search === undefined ? <><Search />搜索与筛选</> : <><X />收起</>}
      </button>}
      <button type="button" disabled={busy} aria-label="刷新模型目录" title="刷新模型目录"
        onClick={() => { close(); picker.reload() }}><RefreshCw size={14} /></button>
    </div>
    {search !== undefined && <div className={m.search} id={panel}
      onKeyDown={e => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); close() }
      }}>
      <div className={m.filters}>
        <input type="search" aria-label="筛选模型" autoFocus disabled={busy}
          placeholder="名称或模型 ID" value={search} onChange={e => setSearch(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') e.preventDefault()
            if (e.key === 'ArrowDown' && matches.length) {
              e.preventDefault()
              results.current?.querySelector('button')?.focus()
            }
          }} />
        <select aria-label="模型系列" disabled={busy} value={family} onChange={e => setFamily(e.target.value)}>
          <option value="">全部系列</option>
          {families.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </div>
      {matches.length ? <div key={family + '/' + search} ref={results} className={m.results}
        role="group" aria-label={'匹配模型 ' + matches.length + ' 个'}>
        {matches.map(model => <button key={model.modelName} type="button" disabled={busy}
          aria-pressed={model.modelName === choice.modelName} onClick={() => choose(model.modelName)}>
          <span><bdi>{modelLabel(model)}</bdi>
            {model.displayName !== model.modelName && <small><bdi>{model.modelName}</bdi></small>}
          </span>
          {model.modelName === choice.modelName && <Check aria-hidden />}
        </button>)}
      </div> : <small role="status">没有匹配的模型，请更换关键词或系列。</small>}
    </div>}
    {models && <>
      {!models.length && <small>目录暂不可用，可跟随 Anna 默认模型。</small>}
      {missing ? <small role="alert">上次选择的模型不在目录中，请重新选择或刷新。</small>
        : needsVision ? <small role="alert">请选择明确支持图片理解的模型。</small>
        : incompatible ? <small role="alert">该模型的思考选项有变化，请重新选择强度。</small>
        : selected?.thinking?.mandatory ? <small>此模型始终开启思考。</small>
        : selected && !selected.thinking?.supported ? <small>目录未提供可调的思考能力。</small> : null}
      {choice.modelName && !missing && <small>Anna 可能改用其他模型，以调用结果为准。</small>}
      {warning && <small>{warning}</small>}
    </>}
  </div>
}
