import type { Placement } from '../photos/planner'
import { useState } from 'react'
import type { GenerateRequest, Plan, ThemeId } from '../contracts'
import { ModelPicker, type Picker } from './ModelPicker'
import { batchCount, callsPerRun } from '../ai/batches'
import s from './studio.module.css'

export type Checkpoint = { request: GenerateRequest; theme: ThemeId; photos: Placement[]; plan: Plan }

type Props = {
  agent?: boolean
  checkpoint: Checkpoint
  picker: Picker
  resume(): void
  open(plan: Plan): void
  reset(): void
}

export function GenerationReview({ checkpoint, picker, resume, open, reset, agent }: Props) {
  const { plan, request } = checkpoint
  const { pages } = plan
  const [excluded, setExcluded] = useState<Set<number>>(() => new Set())
  const target = request.pageCount
  const missing = target - pages.length
  const selected = pages.length - excluded.size
  const overflow = missing < 0
  function toggle(index: number) {
    const next = new Set(excluded)
    if (next.has(index)) next.delete(index)
    else next.add(index)
    setExcluded(next)
  }
  return <section className={s.generationReview} aria-label="已生成的页面">
    <h2>已生成 {pages.length} 页，目标 {target} 页</h2>
    <p>进度只保留在当前页面。刷新前请先进入编辑器保存草稿。</p>
    {agent && <p>使用已有页面时将启动 Agent 设计，每页最多追加 7 次调用。</p>}
    {request.autoPhotos && <p>将按保留的页面联网自动配图，搜图另计费。</p>}
    {!!checkpoint.photos.length && <p>指定页码按最终顺序计算，AI 配图跟随保留的内容页。已指定的页码优先。</p>}
    {overflow ? <>
      <p>取消勾选多出的 {-missing} 页，或保留全部内容。{!agent && '无需再次调用 AI。'}</p>
      <div className={s.pageChoices}>
        {pages.map((page, i) => <label key={i}>
          <input type="checkbox" checked={!excluded.has(i)} onChange={() => toggle(i)}
            disabled={page.kind === 'cover' || page.kind === 'summary'} />
          {i + 1}. {page.title}
        </label>)}
      </div>
    </> : missing > 0 && <>
      <p>继续将从已有内容接着写，本轮预计调用 Anna 至多 {Math.min(batchCount(missing), callsPerRun)} 次。也可以直接编辑已有页面。</p>
      <details><summary>查看已生成的标题</summary>
        <ol className={s.pageChoices}>{pages.map((page, i) => <li key={i}>{page.title}</li>)}</ol>
      </details>
      <ModelPicker picker={picker} disabled={false} />
    </>}
    <div className={s.inline}>
      {overflow ? <button className={s.primary} disabled={selected !== target}
        onClick={() => open({ ...plan, pages: pages.filter((_, i) => !excluded.has(i)) })}>
        使用所选 {selected} 页
      </button> : missing > 0 && <button className={s.primary} disabled={picker.blocked} onClick={resume}>继续生成剩余 {missing} 页</button>}
      <button className={s.outline} onClick={() => open(plan)}>使用全部 {pages.length} 页</button>
      <button className={s.ghost} onClick={reset}>放弃本次结果，修改要求</button>
    </div>
  </section>
}
