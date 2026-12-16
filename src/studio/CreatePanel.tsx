import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowLeft, FileText, FolderOpen, Files, ShieldCheck, Search, Sparkles, X } from 'lucide-react'
import { imageFormats, PhotoPanel, usePhotos } from './Photos'
import { imageRequest, photoGuide, type Placement } from '../photos/planner'
import { ModelPicker, type Picker } from './ModelPicker'
import { ColorPicker, useColors } from './Colors'
import { batchCount, callsPerRun } from '../ai/batches'
import { requestsHistory } from '../ai/requirements'
import type { GenerateRequest, ThemeId, PhotoPort } from '../contracts'
import { canSelect, formats, listSources, prepareSources, readSource, type SourceFile } from '../sources'
import s from './studio.module.css'
import c from './create.module.css'

type Props = {
  port?: PhotoPort
  picker?: Picker
  agent?: boolean
  setAgent?(enabled: boolean): void
  busy: boolean
  back(): void
  generate(request: GenerateRequest, theme: ThemeId, photos: Placement[]): void
}

export function CreatePanel({ busy, back, generate, port, picker, agent, setAgent }: Props) {
  const [material, setMaterial] = useState('')
  const [audience, setAudience] = useState('')
  const [pageInput, setPageInput] = useState('6')
  const pageHelp = useId()
  const colors = useColors('light', material)
  const [rows, setRows] = useState<SourceFile[]>([])
  const [notice, setNotice] = useState('')
  const [preview, setPreview] = useState<SourceFile>()
  const files = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const selected = rows.filter(r => r.checked)
  const pending = selected.find(r => !r.text)?.file
  // Reject exponent syntax such as "1e3" before it can trigger paid requests.
  const pageCount = /^[0-9]+$/.test(pageInput) ? Number(pageInput) : 0
  const photos = usePhotos(pageCount)
  const active = !!(rows.length || (notice && !photos.folder.length && !photos.items.length))
  const [show, setShow] = useState(false)
  const hint = imageRequest(material)
  const [auto, setAuto] = useState<boolean>()
  const wantsPhoto = hint !== undefined
  const automatic = wantsPhoto && !!port && (auto ?? (!photos.items.length || /每一?页|所有页|各页|逐页|every slide/i.test(material)))
  const textOnly = wantsPhoto && !photos.items.length && !automatic
  const pageError = !pageCount ? '页数请填写大于 0 的整数，例如 12。'
    : !Number.isSafeInteger(pageCount) ? '页数过大，浏览器无法精确表示，请输入较小的页数。' : ''
  const batches = pageError ? 0 : batchCount(pageCount)
  const tooLong = material.trim().length > (active ? 1000 : 12000)
  const instruction = useDeferredValue(material.trim())
  const ready = !picker?.blocked && !photos.issue && !photos.busy && !show && colors.valid && !pageError && !!material.trim() && !tooLong && !busy &&
    (!active || (!!selected.length && !pending && instruction === material.trim()))

  // Read one at a time. A cleared folder, a deselected file or a closed form
  // invalidates stale asynchronous results, including a pending PDF parser.
  useEffect(() => {
    if (!pending) return
    const controller = new AbortController()
    const finish = (result: Partial<SourceFile>) => {
      if (!controller.signal.aborted) setRows(list => list.map(r => r.file === pending ? { ...r, ...result } : r))
    }
    void readSource(pending, controller.signal).then(text => finish({ text })).catch(e => finish({
      checked: false, error: e instanceof Error && /[\u4e00-\u9fff]/.test(e.message)
        ? e.message : '无法读取，请检查文件格式或编码',
    }))
    return () => controller.abort()
  }, [pending])

  const sources = useMemo(() => {
    if (pending) return []
    return prepareSources(rows.flatMap(r => r.checked && r.text ? [r.text] : []), instruction.slice(0, 1000))
  }, [rows, pending, instruction])
  const total = sources.reduce((n, t) => n + t.length, 0)
  const shortened = sources.some((text, i) => text !== selected[i].text)
  const problems = rows.filter(r => r.error).length
  const folderAvailable = 'webkitdirectory' in HTMLInputElement.prototype

  function add(input: HTMLInputElement) {
    if (!input.files?.length || busy) return
    const documents = photos.collect(Array.from(input.files), input === folder.current)
    input.value = ''
    if (!documents.length) return
    const list = listSources(documents, rows)
    setRows(list.entries)
    setNotice(list.notice)
  }
  function toggle(target: SourceFile) {
    if (!target.checked && !canSelect([...selected, target])) return
    setRows(rows.map(r => r !== target ? r : { ...r, text: undefined, checked: !r.checked }))
  }
  function clear() {
    setRows([])
    setPreview(undefined)
    setNotice('')
  }
  function submit() {
    if (!ready || active && sources.length !== selected.length) return
    const guide = photoGuide(photos.items)
    generate({
      material: material.trim(), audience: audience.trim() || '根据演示要求与内容判断合适的听众',
      pageCount, ...(active ? { sources } : {}), ...(guide ? { photoGuide: guide } : {}),
      ...(automatic ? { autoPhotos: true } : {}),
    }, colors.theme, photos.items)
  }

  return <form className={s.create} onSubmit={e => { e.preventDefault(); submit() }}>
    <button type="button" className={s.ghost} disabled={busy} onClick={back}><ArrowLeft />返回首页</button>
    <h1>AI 新建演示文稿</h1>
    <fieldset disabled={busy} className={c.columns}>
      <section className={c.sources} aria-label="原始资料">
        <div className={c.line}>
          <h2>原始资料</h2>
          {active || notice ? <button type="button" className={s.ghost} onClick={clear}>清空资料</button>
            : <small>可选</small>}
        </div>
        <input hidden ref={el => { folder.current = el; el?.setAttribute('webkitdirectory', '') }}
          type="file" multiple aria-label="选择本地文件夹" onChange={e => add(e.target)} />
        <input hidden ref={files} type="file" multiple aria-label="选择本地资料文件"
          accept={formats + ',' + imageFormats} onChange={e => add(e.target)} />
        <div className={active ? c.compact : c.picker}>
          {!active && <span className={c.symbol}><FolderOpen /></span>}
          {!active && <strong>把一组资料整理成演示文稿</strong>}
          <div className={c.controls}>
            {folderAvailable && <button className={c.folder} type="button" disabled={photos.busy} onClick={() => folder.current?.click()}>
              <FolderOpen />添加文件夹</button>}
            <button className={s.outline} type="button" disabled={photos.busy} onClick={() => files.current?.click()}>
              <Files />添加文件</button>
          </div>
          {!active && <small>支持 DOCX、XLSX、PPTX、文本型 PDF<br />以及 TXT、Markdown、CSV、TSV</small>}
        </div>
        {!active && notice && <div className={c.hint} role="status">{notice}</div>}
        {active && <>
          <div className={c.line} role="status">
            <strong>{pending ? '正在读取资料…' : '已选 ' + selected.length + ' 份 · ' + total + ' 字'}</strong>
            {selected.length > 0 && <button type="button" className={c.link}
              onClick={() => setRows(rows.map(r => ({ ...r, text: undefined, checked: false })))}>取消选择</button>}
          </div>
          {rows.length > 0 && <div className={c.list}>
            {rows.map(row => {
              const index = selected.indexOf(row)
              const exceeds = !row.checked && !canSelect([...selected, row])
              return <div key={row.path} className={c.row}>
                <label title={row.path}>
                  <input type="checkbox" disabled={!!row.error || exceeds} checked={row.checked}
                    onChange={() => toggle(row)} aria-label={row.path} />
                  <span><bdi>{row.path}</bdi>
                    {row.error && <small className={c.issue}>{row.error}</small>}
                    {exceeds && !row.error && <small>已达数量或大小上限，请先取消其他勾选</small>}
                  </span>
                </label>
                {sources[index] && <button type="button" className={c.link}
                  aria-label={'预览 ' + row.path} onClick={() => { setPreview(row); dialog.current?.showModal() }}>
                  {row.text === sources[index] ? '预览' : '看摘录'} · {sources[index].length} 字
                </button>}
              </div>
            })}
          </div>}
          {(notice || problems > 0 || !selected.length || shortened) && <div className={c.hint} role="status">
            {notice && <p>{notice}</p>}
            {problems > 0 && <p>{problems} 份无法读取，已排除。详情见文件列表。</p>}
            {!selected.length && <p>请勾选可用资料，或清空资料后仅用文字生成。</p>}
            {shortened && <p>资料较长，已按要求摘录部分段落。请预览后再生成。</p>}
          </div>}
        </>}
        <div className={c.privacy}><ShieldCheck /><small>在本机提取文字。点击生成后，所选资料的预览文字和演示要求会发送给 Anna AI。原文件、文件名和路径不会上传。</small></div>
        <PhotoPanel port={port} photos={photos} hint={hint} show={show} toggle={setShow} />
      </section>
      <div className={c.settings}>
        <label>{active ? '一句话描述演示要求' : '主题或材料'}
          <textarea autoFocus required rows={4}
            placeholder={active ? '例如，给区域负责人做一份进度汇报，突出完成情况、风险和下一步。' : '描述想讲的内容，或添加资料后用一句话说明要求…'}
            value={material} onChange={e => setMaterial(e.target.value)} />
        </label>
        {tooLong && <small className={c.issue} role="alert">请将{active ? '演示要求缩短至 1000' : '主题或材料缩短至 12000'} 字以内。</small>}
        <div className={c.pageSettings}>
          <div className={s.formRow}>
            <label>听众<input value={audience} maxLength={200} placeholder="选填，如区域负责人"
              onChange={e => setAudience(e.target.value)} /></label>
            <label>页数<input required inputMode="numeric" pattern="[0-9]+" placeholder="输入页数"
              aria-invalid={!!pageError} aria-describedby={pageHelp}
              value={pageInput} onChange={e => setPageInput(e.target.value)} /></label>
          </div>
          <small id={pageHelp} role="status" className={pageError || batches > callsPerRun ? c.hint : undefined}>
            {pageError || (pageCount === 1 ? '单页直接展示正文，不加封面和总结。'
              : pageCount === 2 ? '封面和总结各 1 页。'
              : '总页数含封面和总结。')}
            {batches > 1 && <>预计分 {batches} 批生成。每批向 Anna 发送{active ? '所选资料' : '材料'}并消耗额度，可停止后续批次。</>}
            {batches > callsPerRun && <strong>每次最多生成 {callsPerRun} 批，完成后可点击继续。</strong>}
          </small>
        </div>
        <ColorPicker choice={colors} creating />
        {picker && <ModelPicker picker={picker} disabled={busy} />}
        {agent !== undefined && <div>
          <label className={s.inline}><input type="checkbox" checked={agent}
            onChange={e => setAgent?.(e.target.checked)} />Agent 设计</label>
          <small>{agent ? (picker?.selected?.vision
            ? '让模型逐页构图、查看渲染结果并修正。配图和页面预览将发送给 Anna。'
            : '根据对象与排版检测逐页设计。选用视觉模型可查看配图与页面预览。') +
            '每页最多追加 7 次调用，可随时停止。' : '采用基础排版，配图保留在本机。'}</small>
        </div>}
        {requestsHistory(material) && <small>生成后检查历史介绍，缺少具体史实时最多再调用一次 AI 补充。</small>}
        {wantsPhoto && (port ? <div className={c.automatic}>
          <label className={s.inline}><input type="checkbox" checked={automatic}
            onChange={e => setAuto(e.target.checked)} />自动配图</label>
          <small>{automatic ? '用' + (active ? '演示要求' : '页面内容') + '中的关键词联网配图，保留手选图片。每页最多 1 张，全稿最多 12 张。Anna 搜图和取图另计费。'
            : photos.items.length ? '只使用已选图片。' : '自动配图已关闭，可手选图片或生成文字稿。'}</small>
          {!photos.items.length && <button type="button" className={s.outline} disabled={photos.busy} onClick={() => setShow(true)}>
            <Search />搜索并选择图片</button>}
        </div> : !photos.items.length && <small className={c.hint}>当前无法联网配图，请添加本地图片或仅生成文字稿。</small>)}
        <button type="submit" className={textOnly ? s.outline : s.primary} disabled={!ready}>
          <Sparkles />{pageError ? '生成演示文稿' : textOnly ? '仅生成 ' + pageCount + ' 页文字稿' : '生成 ' + pageCount + ' 页演示文稿'}
        </button>
      </div>
    </fieldset>
    <dialog ref={dialog} className={c.preview} aria-label="发送内容预览" onClose={() => setPreview(undefined)}>
      <div className={c.line}>
        <h2><FileText />发送内容预览</h2>
        <button className={s.icon} type="button" aria-label="关闭预览" onClick={() => dialog.current?.close()}><X /></button>
      </div>
      {preview && <><p><bdi>{preview.path}</bdi></p><pre>{sources[selected.indexOf(preview)]}</pre></>}
    </dialog>
  </form>
}
