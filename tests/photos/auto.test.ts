import JSZip from 'jszip'
import { afterEach, expect, test, vi } from 'vitest'
import type { ImageCandidate, PhotoPort, Plan } from '../../src/contracts'
import { layout } from '../../src/layout'
import { autoIllustratedDeck, type AutoPhotoOptions } from '../../src/photos/auto'
import * as decode from '../../src/photos/decode'
import { imageRequest } from '../../src/photos/planner'
import { createPhotos, type HostWeb } from '../../src/photos/web'
import { exportPptx } from '../../src/pptx'
import { jpeg, png } from './fixtures'

const brief = '做一份杭州西湖秋天旅行的 PPT，需要图片跟历史介绍'
const site = ' site:commons.wikimedia.org'
const pngPhoto = { dataUrl: png, width: 1, height: 1 }
const jpegPhoto = { dataUrl: jpeg, width: 3, height: 2 }
const file = new Blob([Uint8Array.from(atob(png.split(',')[1]), c => c.charCodeAt(0))], { type: 'image/png' })

function candidate(title: string): ImageCandidate {
  return { title, image: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/' + title + '.png',
    url: 'https://commons.wikimedia.org/wiki/File:' + title + '.png', width: 1500, height: 900 }
}
const lake = candidate('Lake')
const tower = candidate('Tower')
const other = { title: 'Lake', url: 'https://example.org/article', image: 'https://example.org/lake.png' }

function draft(...queries: string[]): Plan {
  return { title: '标题全文禁止外传', pages: queries.map((imageQuery, i) => ({
    kind: i ? 'points' : 'cover', title: '内部标题' + i, imageQuery,
    items: i ? [{ label: '私密标签', detail: '资料原文不得外传' }] : [],
  })) }
}
function host(items = [lake]) {
  return {
    search: vi.fn<PhotoPort['search']>().mockResolvedValue({ items, cost: 0.7 }),
    download: vi.fn<PhotoPort['download']>().mockResolvedValue({ file, license: 'Author · CC BY' }),
  }
}
function build(options: Partial<AutoPhotoOptions> = {}) {
  return autoIllustratedDeck({ layout: { layout }, plan: draft('West Lake'), theme: 'light', photos: [],
    material: brief, signal: new AbortController().signal, ...options })
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

test.each([brief, '杭州秋天的西湖，要有图片跟历史介绍', '图片和历史介绍必须都有', '每页带照片',
  '杭州秋游，图片和历史介绍', '西湖导览，历史背景及照片',
  '西湖秋游，图文并茂', '给每一页加实景图', 'include photos'])('explicit photo request %s', material => {
  expect(imageRequest(material)).toBeDefined()
})
test.each(['不要配图', '做西湖的历史介绍，纯文字', '配图，还是不要配图', '请使用我上传的图片',
  '西湖指南，禁止联网，附上照片', '介绍自动配图技术', '介绍图像识别', '请添加折线图', '西湖旅游指南',
  '插入图表和柱状图', '仅用文字', '手动配图', 'do not search for images'])('never searches for %s', async material => {
  const port = host()
  const deck = await build({ port, material })
  expect(port.search).not.toHaveBeenCalled()
  expect(deck).toStrictEqual(layout(draft('West Lake'), 'light'))
})

test('the Anna search and Commons file flow produces an embedded native picture with attributed notes', async () => {
  const web = {
    imageSearch: vi.fn<HostWeb['imageSearch']>().mockResolvedValue({ results: [
      { image_url: lake.image, source_url: lake.url, title: lake.title },
    ], quota_consumed: 1.2 }),
    imageFetch: vi.fn<HostWeb['imageFetch']>(),
  }
  const artist = { Artist: { value: 'Author' }, LicenseShortName: { value: 'CC0' } }
  const metadata = { query: { pages: [{ imageinfo: [{ url: lake.image, extmetadata: artist }] }] } }
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(metadata)).mockResolvedValueOnce(new Response(file))
  vi.stubGlobal('fetch', fetch)
  const decoder = vi.spyOn(decode, 'decodePhoto').mockResolvedValue(pngPhoto)
  const onUsage = vi.fn()
  const deck = await build({ port: createPhotos(web), onUsage })
  expect(web.imageSearch).toHaveBeenCalledExactlyOnceWith({ query: 'West Lake' + site, max_results: 8 })
  expect(web.imageFetch).not.toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(decoder.mock.calls[0][0].size).toBe(file.size)
  expect(onUsage.mock.calls.map(([usage]) => usage)).toEqual([
    { page: 1, action: 'search', cost: 1.2 }, { page: 1, action: 'download', cost: 0 },
  ])
  expect(deck.photoSources).toEqual([
    { page: 1, url: lake.url, title: lake.title, license: expect.stringContaining('Author · CC0') },
  ])
  const zip = await JSZip.loadAsync(await exportPptx({ deck }))
  expect(await zip.file('ppt/slides/slide1.xml')!.async('string')).toContain('<p:pic>')
  const notes = await zip.file('ppt/notesSlides/notesSlide1.xml')!.async('string')
  expect(notes).toContain(lake.url)
  expect(notes).toContain('CC0')
  expect(await zip.file(/^ppt\/media\/[^/]+$/)[0].async('base64')).toBe(png.split(',')[1])
})

test('fixed and AI-matched images survive, auto supplements only uncovered pages and keeps their source', async () => {
  const plan = draft('A lake', 'Historic tower', 'West Lake')
  plan.pages[1].photoId = 'img2'
  const photos = [
    { id: '1', page: '1', label: 'secret.png', photo: jpegPhoto },
    { id: '2', page: '1', label: 'auto.png', auto: true, photo: jpegPhoto, source: { title: tower.title, url: tower.url } },
  ]
  const before = structuredClone({ plan, photos })
  const port = host([tower, lake])
  vi.spyOn(decode, 'decodePhoto').mockResolvedValue(pngPhoto)
  const deck = await build({ port, material: '每页带照片', plan, photos })
  expect({ plan, photos }).toStrictEqual(before)
  expect(port.search).toHaveBeenCalledExactlyOnceWith('West Lake' + site)
  expect(port.download).toHaveBeenCalledExactlyOnceWith(lake)
  expect(deck.photoSources?.map(s => s.page)).toEqual([2, 3])
  expect(JSON.stringify(deck)).not.toMatch(/secret\.png|auto\.png/)
  for (const [i, slide] of deck.slides.entries()) {
    expect(slide.shapes).toContainEqual(expect.objectContaining({ previewDataUrl: i < 2 ? jpeg : png }))
  }
})

test('limits search to the public instruction with attachments and shares a query between pages', async () => {
  const port = host([lake, tower])
  vi.spyOn(decode, 'decodePhoto').mockResolvedValueOnce(pngPhoto).mockResolvedValueOnce(jpegPhoto)
  const plan = draft('Sensitive Person', 'Other Name')
  const deck = await build({ plan, port, publicBriefOnly: true })
  expect(port.search).toHaveBeenCalledExactlyOnceWith('杭州西湖秋天' + site)
  expect(port.download.mock.calls.map(([c]) => c)).toEqual([lake, tower])
  expect(deck.photoSources?.map(p => p.page)).toEqual([1, 2])
  port.search.mockClear()
  const safe = await build({ plan, port, publicBriefOnly: true, material: '根据附件制作六页汇报，每页带照片' })
  expect(port.search).not.toHaveBeenCalled()
  expect(safe.warnings.join(' ')).toContain('手动选图')
  expect(safe.photoSources).toBeUndefined()
})

test('only one short fallback search for a deck and no reuse of identical decoded pixels', async () => {
  const plan = draft('A long query', 'Another query')
  const port = host([lake, tower])
  port.search.mockResolvedValueOnce({ items: [] })
  vi.spyOn(decode, 'decodePhoto').mockResolvedValue(pngPhoto)
  const deck = await build({ port, plan })
  expect(port.search.mock.calls.map(([query]) => query)).toEqual([
    'A long query' + site, '杭州西湖' + site, 'Another query' + site,
  ])
  expect(deck.photoSources).toHaveLength(1)
  expect(deck.warnings.join(' ')).toContain('实际新增 1 张')
  expect(port.download).toHaveBeenCalledTimes(2)
})

test('a six-page short brief reuses short fallback results and selects by the page subject locally', async () => {
  const island = candidate('Island')
  const plan = draft('West Lake', 'West Lake Pagoda', 'West Lake Island', 'Fourth', 'Fifth', 'Sixth')
  plan.pages[0].title = '杭州西湖'
  plan.pages[1].title = '雷峰塔的由来'
  const port = host([])
  port.search.mockResolvedValueOnce({ items: [] })
    .mockResolvedValueOnce({ items: [lake, island, { ...tower, title: '雷峰塔' }] })
  // Two distinct successful images are sufficient to check that the
  // page-specific landmark wins over the next search hit in the cache.
  vi.spyOn(decode, 'decodePhoto').mockResolvedValueOnce(pngPhoto).mockResolvedValue(jpegPhoto)
  const deck = await build({ port, plan })
  expect(port.search.mock.calls.map(([query]) => query)).toEqual([
    'West Lake' + site, '杭州西湖' + site, 'West Lake Pagoda' + site, 'West Lake Island' + site,
  ])
  expect(deck.photoSources?.map(s => s.title)).toEqual(['Lake', '雷峰塔'])
  expect(deck.warnings.join(' ')).toContain('计划补充 3 张')
})

test('a travel title with season and suffix falls back to the place, preserving the cover', async () => {
  const plan = draft('', 'A pagoda', 'A bridge', 'An island', 'A promenade', 'A sunset')
  const port = host([])
  port.search.mockResolvedValueOnce({ items: [] }).mockResolvedValueOnce({ items: [lake] })
  vi.spyOn(decode, 'decodePhoto').mockResolvedValue(pngPhoto)
  const deck = await build({ port, plan, material: '杭州西湖秋日之旅，做一份六页旅行指南，要有图片跟历史介绍。' })
  expect(port.search.mock.calls.map(([query]) => query).slice(0, 2)).toEqual([
    '杭州西湖秋日之旅' + site, '杭州西湖' + site,
  ])
  expect(deck.photoSources?.[0].page).toBe(1)
})

test('a failed paid retrieval never advances to another candidate or page', async () => {
  const port = host([])
  port.search.mockResolvedValueOnce({ items: [] }).mockResolvedValueOnce({ items: [other, { ...other,
    url: 'https://example.org/second', image: 'https://example.org/second.png' }] })
  port.download.mockRejectedValueOnce(Error('Anna 额度不足'))
  const deck = await build({ material: '杭州西湖，每页带照片', port, plan: draft('杭州西湖', '西湖断桥') })
  expect(port.search).toHaveBeenCalledTimes(2)
  expect(port.download).toHaveBeenCalledExactlyOnceWith(other)
  expect(deck.warnings.join(' ')).toContain('已停止后续联网配图')
})

test('a Commons-only brief cannot trigger a broad search or paid fetch', async () => {
  const port = host([other])
  const deck = await build({ material: '杭州西湖，自动配图，仅使用维基共享资源', port, plan: draft('杭州西湖') })
  expect(port.search).toHaveBeenCalledExactlyOnceWith('杭州西湖' + site)
  expect(port.download).not.toHaveBeenCalled()
  expect(deck.warnings.join(' ')).toContain('实际新增 0 张')
})

test('explicit page and quantity instructions limit searches, including when the page is already occupied', async () => {
  const port = host([lake])
  vi.spyOn(decode, 'decodePhoto').mockResolvedValue(pngPhoto)
  const plan = draft('West Lake', 'Pagoda', 'Island')
  const material = '杭州西湖，第 2 页添加一张照片'
  const illustrated = await build({ plan, port, material })
  expect(port.search).toHaveBeenCalledExactlyOnceWith('Pagoda' + site)
  expect(illustrated.photoSources?.[0].page).toBe(2)
  port.search.mockClear()
  await build({ plan, port, material, photos: [{ id: '1', page: '2', label: 'manual', photo: jpegPhoto }] })
  expect(port.search).not.toHaveBeenCalled()
  await build({ plan, port, material: '杭州西湖，每页不要超过三行字，需要一张照片' })
  expect(port.search).toHaveBeenCalledOnce()
})

test('skips oversized or signed hits, prefers clear credit, moves to a readable direct alternative', async () => {
  const preferred = { ...tower, title: 'Lake Tower', license: 'CC BY' }
  const port = host([{ ...tower, width: 50000 }, { ...lake, url: lake.url + '?token=secret' }, lake, preferred])
  port.download.mockRejectedValueOnce(new Error('无效图片'))
  vi.spyOn(decode, 'decodePhoto').mockResolvedValue(pngPhoto)
  const deck = await build({ port })
  expect(port.search).toHaveBeenCalledOnce()
  expect(port.download.mock.calls.map(([c]) => c)).toEqual([preferred, lake])
  expect(deck.photoSources?.[0].url).toBe(lake.url)
})

test('missing service, empty results and permission denial report failure without false success', async () => {
  const port = host([])
  const unavailable = await build()
  const empty = await build({ port })
  expect(port.search).toHaveBeenCalledTimes(2)
  port.search.mockClear().mockRejectedValue(Error('Anna 无权限'))
  const denied = await build({ plan: draft('A lake', 'Another Lake'), port })
  expect(port.search).toHaveBeenCalledOnce()
  expect(port.download).not.toHaveBeenCalled()
  expect(denied.warnings.join(' ')).toContain('权限')
  for (const deck of [unavailable, empty, denied]) {
    expect(deck.photoSources).toBeUndefined()
    expect(deck.warnings.every(m => m.includes('配图'))).toBe(true)
    expect(deck.warnings.join(' ')).toContain('实际新增 0 张')
  }
})

test('cancellation returns before a late response without requesting the next image', async () => {
  const port = host()
  const ac = new AbortController()
  let reply!: (result: { items: ImageCandidate[] }) => void
  port.search.mockReturnValue(new Promise(resolve => { reply = resolve }))
  const result = build({ port, signal: ac.signal })
  ac.abort()
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  reply({ items: [lake] })
  await Promise.resolve()
  expect(port.search).toHaveBeenCalledOnce()
  expect(port.download).not.toHaveBeenCalled()
})

test('development host accepts 127.0.0.1 only for its own exact origin and image path', async () => {
  const origin = 'http://127.0.0.1:8008'
  const path = '/_dev/web-images/afb123.png'
  vi.stubGlobal('location', new URL(origin))
  const fetch = vi.fn().mockResolvedValue(new Response(file))
  vi.stubGlobal('fetch', fetch)
  const result = { bytes_size: file.size, mime_type: file.type, quota_consumed: 1 }
  const imageFetch = vi.fn<HostWeb['imageFetch']>().mockResolvedValue({ ...result, get_url: origin + path })
  const port = createPhotos({ imageSearch: vi.fn(), imageFetch })
  expect((await port.download(other)).file.size).toBe(file.size)
  for (const get_url of ['http://127.0.0.1:8009' + path, 'http://localhost:8008' + path, origin + '/wrong.png']) {
    imageFetch.mockResolvedValueOnce({ ...result, get_url })
    await expect(port.download(other)).rejects.toThrow()
  }
  expect(fetch).toHaveBeenCalledOnce()
})
