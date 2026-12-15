import { useEffect, useRef, useState } from 'react'
import { ImagePlus, Images, Search, X } from 'lucide-react'
import type { ImageCandidate, PhotoPort } from '../contracts'
import { commonsFile } from '../photos/web'
import { decodePhoto } from '../photos/decode'
import { firstAvailable, maxPhotos, placementIssue, type Placement } from '../photos/planner'
import { visiblePath } from '../sources'
import { errorMessage } from './review'
import c from './photos.module.css'
import s from './studio.module.css'

export const imageFormats = '.png,.jpg,.jpeg,.webp'
const labelOf = (file: File) => file.webkitRelativePath || file.name
const bill = (amount?: number) => amount === undefined ? '' : ' · 消耗 ' + amount + ' 额度'

export function usePhotos(pageCount: number) {
  const [items, setItems] = useState<Placement[]>([])
  const [folder, setFolder] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const issue = pageCount > 0 ? placementIssue(items, pageCount) : ''
  const room = items.length < maxPhotos
  const add = (entry: Omit<Placement, 'id' | 'page'>) => {
    const id = crypto.randomUUID()
    setItems(list => [...list, { ...entry, id, page: firstAvailable(list) }])
  }
  async function local(files: File[]) {
    const errors: string[] = []
    let count = items.length
    setBusy(true)
    setNotice('')
    try {
      for (const file of files) {
        if (count >= maxPhotos) { errors.push('一次最多使用 ' + maxPhotos + ' 张配图。'); break }
        try {
          const photo = await decodePhoto(file)
          add({ photo, label: file.name })
          count++
        } catch (e) { errors.push(file.name + ' · ' + errorMessage(e)) }
      }
      setNotice(errors.slice(0, 2).join(' ') + (errors.length > 2 ? ' 另有 ' + (errors.length - 2) + ' 张未添加。' : ''))
    } finally { setBusy(false) }
  }
  function collect(files: File[], fromFolder: boolean) {
    const photos: File[] = []
    const sources: File[] = []
    for (const file of files) {
      if (/\.(png|jpe?g|webp)$/i.test(file.name) && visiblePath(file)) photos.push(file)
      else sources.push(file)
    }
    if (photos.length) {
      if (fromFolder) {
        const merged = new Map([...folder, ...photos].map(file => [labelOf(file), file]))
        setFolder([...merged.values()].slice(0, 300))
        setNotice(merged.size > 300 ? '文件夹仅列出前 300 张图片，请单独添加其他图片。' : '')
      } else void local(photos)
    }
    return sources
  }
  return { items, setItems, folder, setFolder, busy, setBusy, issue, notice, setNotice, room, add, local, collect }
}

type Photos = ReturnType<typeof usePhotos>
type SearchProps = { port: PhotoPort; photos: Photos; suggested: string; close(): void }

function ImageSearch({ port, photos, suggested, close }: SearchProps) {
  const modal = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState(suggested)
  const [commons, setCommons] = useState(true)
  const [loading, setLoading] = useState('')
  const [results, setResults] = useState<ImageCandidate[]>([])
  const [info, setInfo] = useState('')
  const [error, setError] = useState('')
  useEffect(() => { modal.current?.showModal() }, [])
  const canSearch = !loading && !!query.trim() && photos.room

  async function search() {
    if (!canSearch) return
    setLoading('search')
    setError('')
    setInfo('')
    setResults([])
    try {
      const scoped = commons
      const { items, cost } = await port.search(query.trim() + (scoped && !/\bsite:commons\.wikimedia\.org\b/i.test(query) ? ' site:commons.wikimedia.org' : ''))
      const visible = scoped ? items.filter(commonsFile) : items
      setResults(visible)
      setInfo((visible.length ? '找到 ' + visible.length + ' 张候选图' : '暂无可用图片，请换关键词或搜图范围') + bill(cost))
    } catch (e) { setError(errorMessage(e)) }
    finally { setLoading('') }
  }

  async function download(item: ImageCandidate) {
    if (loading || !photos.room) return
    setLoading(item.image)
    setError('')
    photos.setBusy(true)
    let paid = ''
    try {
      const { file, cost, license } = await port.download(item)
      paid = bill(cost)
      const photo = await decodePhoto(file)
      const { title, url } = item
      photos.add({ label: title, source: { title, url, license: license ?? item.license }, photo })
      setInfo('已添加到第 ' + firstAvailable(photos.items) + ' 页' + paid + (license ? ' · ' + license : ''))
    } catch (e) { setError(errorMessage(e) + paid) }
    finally { setLoading(''); photos.setBusy(false) }
  }

  return <dialog className={c.modal} ref={modal} aria-label="搜索图片"
    onCancel={e => { if (loading && loading !== 'search') e.preventDefault() }} onClose={close}>
    <div className={c.line}><h2><Search />搜索图片</h2>
      <button type="button" className={s.icon} aria-label="关闭图片搜索" disabled={photos.busy} onClick={close}><X /></button>
    </div>
    <small>仅联网搜索下方关键词，消耗 Anna 额度。维基共享资源可直接添加。请核实使用许可。</small>
    {!commons && <small className={c.note}>用 Anna 取图会另计费并存入云端。部分来源受跨域限制，即使取图成功也可能无法插入。</small>}
    <div className={c.search}>
      <select className={c.scope} aria-label="搜图范围" disabled={!!loading} value={commons ? 'commons' : 'all'}
        onChange={e => { setCommons(e.target.value === 'commons'); setResults([]); setInfo(''); setError('') }}>
        <option value="commons">维基共享资源</option>
        <option value="all">全网搜索</option>
      </select>
      <input autoFocus aria-label="搜图关键词" placeholder="例如 杭州西湖 秋景" value={query} maxLength={90}
        disabled={!!loading} onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void search() } }} />
      <button type="button" className={s.primary} disabled={!canSearch} onClick={search}>
        {loading === 'search' ? '搜索中…' : '搜索'}
      </button>
    </div>
    {info && <small role="status">{info}</small>}
    {error && <p role="alert" className={s.error}>{error}</p>}
    {!!results.length && <div className={c.results}>
      {results.map(item => {
        const chosen = photos.items.some(entry => entry.source?.url === item.url && entry.label === item.title)
        return <article key={item.image} className={c.hit}>
          <div className={c.preview}>
            <Images />
            {item.thumbnail && <img src={item.thumbnail} loading="lazy" referrerPolicy="no-referrer"
              alt={item.title} onError={e => { e.currentTarget.hidden = true }} />}
          </div>
          <strong title={item.title}>{item.title}</strong>
          <a href={item.url} target="_blank" rel="noreferrer noopener" title={item.url}>{new URL(item.url).hostname} ↗</a>
          <small>{item.width && item.height ? item.width + ' × ' + item.height + ' · ' : ''}
            {item.license || '许可待核实'}</small>
          <button type="button" className={s.outline} disabled={!!loading || chosen || !photos.room}
            onClick={() => download(item)}>{chosen ? '已添加' : loading === item.image ? '正在取图…' : commonsFile(item) ? '直接添加' : '用 Anna 取图并添加'}</button>
        </article>
      })}
    </div>}
    <div className={c.line}>
      <small>已选 {photos.items.length} / {maxPhotos} 张，可在新建页调整页码。</small>
      <button type="button" className={s.outline} disabled={photos.busy} onClick={close}>完成选图</button>
    </div>
  </dialog>
}

type Props = { port?: PhotoPort; photos: Photos; hint?: string; show: boolean; toggle(open: boolean): void }

export function PhotoPanel({ port, photos, hint, show, toggle }: Props) {
  const pick = useRef<HTMLInputElement>(null)
  const [selected, setSelected] = useState('')
  const { items, folder, room, busy } = photos
  function update(item: Placement, fields: Partial<Placement>) {
    photos.setItems(list => list.map(other => item.id === other.id ? { ...other, ...fields } : other))
  }
  const file = folder.find(f => labelOf(f) === selected) ?? folder[0]
  return <section className={c.panel} aria-label="演示配图">
    <div className={c.line}>
      <h2>配图{items.length > 0 && <small>{items.length} 张</small>}</h2>
      <div className={c.buttons}>
        <button type="button" className={s.outline} onClick={() => pick.current?.click()} disabled={!room || busy}>
          <ImagePlus />添加图片</button>
        {port && <button type="button" className={s.outline} onClick={() => toggle(true)} disabled={!room || busy}>
          <Search />搜索图片</button>}
      </div>
    </div>
    <input type="file" multiple hidden ref={pick} aria-label="选择本地配图" accept={imageFormats}
      onChange={e => {
        const files = Array.from(e.target.files ?? [])
        e.target.value = ''
        if (files.length) void photos.local(files)
      }} />
    <small>支持 JPG、PNG、WebP，每张最多 12 MiB。每页 1 张，最多 {maxPhotos} 张。</small>
    {file && <div className={c.fromFolder}>
      <label>文件夹中的图片（{folder.length}）
        <select value={labelOf(file)} onChange={e => setSelected(e.target.value)}>
          {folder.map(f => <option key={labelOf(f)} value={labelOf(f)}>{labelOf(f)}</option>)}
        </select>
      </label>
      <button className={s.outline} type="button" disabled={busy || !room}
        onClick={() => { void photos.local([file]); photos.setFolder(folder.filter(f => f !== file)) }}>加入配图</button>
      <button type="button" className={s.icon} aria-label="清空文件夹图片列表" disabled={busy}
        onClick={() => photos.setFolder([])}><X /></button>
    </div>}
    {busy && <small role="status">正在处理图片…</small>}
    {photos.notice && <small className={c.note}>{photos.notice}</small>}
    {!!items.length && <small>勾选「AI 配页」后，Anna 会根据图片说明选择页面。仅发送配图说明、临时编号和已占用的页码，原图留在本机。</small>}
    {!!items.length && <div className={c.list}>{items.map((item, i) =>
      <div className={c.photo} key={item.id}>
        <img alt={'配图 ' + (i + 1)} src={item.photo.dataUrl} />
        <div>
          <strong title={item.label}>{item.label}</strong>
          <small>{item.source ? <a href={item.source.url} target="_blank" rel="noreferrer noopener">查看出处 ↗</a> : '本机'}
            {' · ' + item.photo.width + ' × ' + item.photo.height}</small>
        </div>
        <div className={c.position}>
          <label><input type="checkbox" checked={!!item.auto} disabled={busy} aria-label={'配图 ' + (i + 1) + ' AI 配页'}
            onChange={e => update(item, { auto: e.target.checked })} />AI 配页</label>
          {!item.auto && <label>第<input disabled={busy} inputMode="numeric" aria-label={'配图 ' + (i + 1) + ' 页码'}
            className={c.pageNumber} value={item.page} onChange={e => update(item, { page: e.target.value })} />页</label>}
        </div>
        <button type="button" className={s.icon} disabled={busy} aria-label={'移除配图 ' + (i + 1)}
          onClick={() => photos.setItems(items.filter(other => other !== item))}><X /></button>
        {item.auto && <label className={c.caption}>图片说明
          <textarea rows={2} aria-label={'配图 ' + (i + 1) + ' 图片说明'} maxLength={300} required disabled={busy}
            placeholder="例如，湖心望向岸边的塔和群山" value={item.description ?? ''}
            onChange={e => update(item, { description: e.target.value })} />
        </label>}
      </div>)}</div>}
    {photos.issue && <small role="alert" className={c.note}>{photos.issue}</small>}
    {show && port && <ImageSearch port={port} photos={photos} suggested={hint ?? ''} close={() => toggle(false)} />}
  </section>
}
