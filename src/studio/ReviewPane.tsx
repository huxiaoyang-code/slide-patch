import { useState } from 'react'
import { Check, LockKeyhole, PencilLine, RefreshCw, Sparkles, X } from 'lucide-react'
import type { EditState, ModelReport } from '../contracts'
import { ModelReceipt } from './ModelReceipt'
import { consentToFormat, objectAt, sameObject, fieldNames, selectionText, type Review, type Suggestion } from './review'
import s from './studio.module.css'

// Keep common edges visible while emphasizing just the replacement, including emoji.
function difference(before: string, after: string) {
  const a = Array.from(before)
  const b = Array.from(after)
  let start = 0
  let end = 0
  const n = Math.min(a.length, b.length)
  while (start < n && a[start] === b[start]) start++
  while (end < n - start && a.at(-1 - end) === b.at(-1 - end)) end++
  return (text: string[]) => <>
    {text.slice(0, start).join('')}<mark>{text.slice(start, text.length - end).join('')}</mark>
    {text.slice(text.length - end).join('')}
  </>
}

type Props = {
  state: EditState
  review: Review
  report?: ModelReport
  reports?: ModelReport[]
  mixed?: boolean
  reason?: string
  update(next?: Review): void
  apply(): void
  recheck(): void
}

export function ReviewPane({ state, review, report, reports, reason, mixed, update, apply, recheck }: Props) {
  const [editing, setEditing] = useState('')
  const { rows, scope } = review
  const count = rows.filter(r => r.checked).length
  const stale = scope.revision !== state.revision
  if (review.design) {
    const { changes, structural } = review.design
    const groups = new Map<string, string[]>()
    for (const change of changes) {
      const grant = scope.grants.find(g => g.id === change.grantId)!
      const id = grant.target.shapeId
      const shape = objectAt(state, grant.target)
      const value = typeof change.value === 'number' ? +change.value.toFixed(2) :
        typeof change.value === 'boolean' ? (change.value ? '开启' : '关闭') : change.value
      const prefix = shape?.kind === 'text' && (grant.target.range || grant.field === 'text')
        ? '「' + selectionText(shape, grant.target) + '」' : ''
      const line = prefix + fieldNames[grant.field] + ' → ' + value
      groups.set(id, [...(groups.get(id) ?? []), line])
    }
    return <>
      <div className={s.paneTitle}><Sparkles />审阅设计</div>
      <div className={s.paneScroll}>
        <ModelReceipt reports={reports ?? []} label="本次设计" />
        <p className={s.muted}>当前页预览，可切换修改前后对照。</p>
        {[...groups].map(([id, list]) => <div className={s.entry} key={id}>
          <div><b>{objectAt(state, scope.grants.find(g => g.target.shapeId === id)!.target)?.name}</b>
            {list.map((line, i) => <small key={i}>{line}</small>)}</div>
        </div>)}
        {structural?.add.map(s => <p key={s.id}>新增 {s.name}{s.kind === 'text' && ' · ' + s.paragraphs.map(p => p.runs.map(r => r.text).join('')).join(' ')}</p>)}
        {structural?.remove.map(shapeId => <p key={shapeId}>移除 {objectAt(state, { slideId: structural.slideId, shapeId })?.name}</p>)}
        {structural?.order && <p>调整本页对象层级</p>}
      </div>
      <div className={s.decisions}>
        {reason && <p className={s.warning}>{reason}</p>}
        <div className={s.inline}>
          <button className={s.outline} onClick={() => update()}>放弃预览</button>
          <button className={s.primary} disabled={!!reason || stale} onClick={apply}><Check />应用设计</button>
        </div>
      </div>
    </>
  }
  function change(id: string, patch: Partial<Suggestion>) {
    update({ ...review, rows: rows.map(r => r.grantId === id ? { ...r, ...patch } : r) })
  }
  return <>
    <div className={s.paneTitle}><Sparkles />审阅建议<small>{count} / {rows.length}</small></div>
    <div className={s.paneScroll}>
      {!review.manual && report && <ModelReceipt reports={[report]} label="本次改写" />}
      {stale && <p role="status" className={s.warning}>已确认部分修改。剩余建议已过期，需重新核对范围和原文。</p>}
      {rows.map(row => {
        const id = row.grantId
        const { target } = scope.grants.find(g => g.id === id)!
        const name = objectAt(state, target)?.name
        const diff = difference(row.before, row.value)
        return <div className={s.suggestion} key={id} data-checked={row.checked}>
          <div className={s.listHead}>
            <label><input type="checkbox" checked={row.checked} disabled={stale}
              onChange={e => change(id, { checked: e.target.checked })} />{name}</label>
            <small>{target.range ? '选中文字' : '整个文本框'}</small>
            <button aria-label={'拒绝' + name} title="拒绝这项建议" onClick={() => {
              update(rows.length === 1 ? undefined : { scope, rows: rows.filter(r => r !== row) })
            }}><X /></button>
          </div>
          <small>原文</small>
          <p className={s.before}>{diff(Array.from(row.before))}</p>
          <div className={s.listHead}>
            <small>建议</small>
            <button className={s.ghost} disabled={stale} onClick={() => setEditing(editing === id ? '' : id)}>
              <PencilLine />{editing === id ? '完成编辑' : '编辑建议'}
            </button>
          </div>
          {editing === id && !stale
            ? <textarea aria-label={'调整' + name + '建议'} rows={3} autoFocus value={row.value}
              onChange={e => change(id, { value: e.target.value })} />
            : <p className={s.after}>{diff(Array.from(row.value))}</p>}
          {state.locks.map((l, i) => l.kind === 'literal' && sameObject(l, target) &&
            <span key={i} className={s.protected}><LockKeyhole />{l.value} 已锁定</span>)}
        </div>
      })}
    </div>
    <div className={s.decisions}>
      {!stale && reason && <p role="alert" className={s.warning}>{reason}</p>}
      {!stale && mixed && <button className={s.outline} onClick={() => update(consentToFormat(review))}>
        统一勾选范围内的格式并预览
      </button>}
      {!stale && !reason && scope.grants.some(g => g.formatPolicy && rows.some(r => r.checked && r.grantId === g.id)) &&
        <p className={s.warning}>选中文字将采用各行首个选中字符的格式。请核对预览后确认。</p>}
      <div className={s.inline}>
        <button className={s.outline} onClick={() => update()}>{rows.length === 1 ? '拒绝' : '全部拒绝'}</button>
        {stale ? <button className={s.primary} onClick={recheck}><RefreshCw />重新核对</button>
          : <button className={s.primary} disabled={!!reason || !count} onClick={apply}>
            <Check />确认 {count} 项
          </button>}
      </div>
    </div>
  </>
}
