import { afterEach, expect, test, vi } from 'vitest'
import { candidates, commonsFile, createPhotos, type HostWeb } from '../../src/photos/web'

const url = 'https://commons.wikimedia.org/wiki/File:Lake.jpg'
const image = 'https://upload.wikimedia.org/wikipedia/commons/1/12/Lake.jpg'
const thumbnail = 'https://encrypted-tbn0.gstatic.com/images?q=thumb'
const hit = { image_url: image, source_url: url, title: 'Lake', thumbnail_url: thumbnail }
const query = { image, url, title: 'Lake' }
const other = { ...query, image: 'https://example.org/lake.jpg', url: 'https://example.org/lake' }
const file = { get_url: 'http://localhost:8080/_dev/web-images/3a.jpg', mime_type: 'image/jpeg',
  bytes_size: 3, quota_consumed: 1 }
const jpeg = () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } })
function mockWeb() {
  return {
    imageSearch: vi.fn<HostWeb['imageSearch']>().mockResolvedValue({ results: [hit, hit], quota_consumed: 0.5 }),
    imageFetch: vi.fn<HostWeb['imageFetch']>().mockResolvedValue(file),
  }
}
afterEach(() => vi.unstubAllGlobals())

test('one metered query, no implicit requests or downloads', async () => {
  const web = mockWeb()
  const port = createPhotos(web)
  await expect(port.search('   ')).rejects.toThrow()
  await expect(port.search(' x '.repeat(80))).rejects.toThrow()
  const result = await port.search(' 杭州西湖 ')
  expect(web.imageSearch).toHaveBeenCalledExactlyOnceWith({ query: '杭州西湖', max_results: 8 })
  expect(result.cost).toBe(0.5)
  expect(result.items).toEqual([{ ...query, thumbnail }])
  expect(web.imageFetch).not.toHaveBeenCalled()
  web.imageSearch.mockRejectedValue({ code: -32603, data: { errorCode: 'QUOTA_EXCEEDED' } })
  await expect(port.search('湖边')).rejects.toThrow(/额度/)
  expect(web.imageSearch).toHaveBeenCalledTimes(2)
})

test('reject unsafe, signed or duplicate sources and unknown preview origins', () => {
  const results = candidates([
    { ...hit, image_url: 'file:///wrong' }, { ...hit, source_url: 'javascript:wrong()' },
    { ...hit, source_url: url + '?X-Amz-Signature=secret' }, { ...hit, image_url: image + '.svg' },
    { ...hit, thumbnail_url: 'https://other.example/photo.jpg' }, hit,
  ])
  expect(results).toEqual([query])
  expect(commonsFile({ ...query, url: 'https://commons.wikimedia.org.fake/wiki/File:Lake.jpg' })).toBeUndefined()
  expect(commonsFile({ ...query, url: url + '%7CFile:second.jpg' })).toBeUndefined()
})

test('public Commons metadata and photo omit credentials, tracking queries and HTML', async () => {
  const web = mockWeb()
  const extmetadata = { LicenseShortName: { value: 'CC0' }, Artist: { value: '<b>Author</b>' } }
  const response = { query: { pages: [{ imageinfo: [{ extmetadata, url: image }] }] } }
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(response)).mockResolvedValueOnce(jpeg())
  vi.stubGlobal('fetch', fetch)
  const result = await createPhotos(web).download({ ...query, image: image + '?utm_source=foo' })
  expect(result.file.size).toBe(3)
  expect(result.license).toContain('Author · CC0')
  expect(fetch.mock.calls[0][0]).toMatch(/^https:\/\/commons\.wikimedia\.org\/w\/api\.php\?/)
  expect(fetch.mock.calls[1][0]).toBe(image)
  for (const [, opts] of fetch.mock.calls)
    expect(opts).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' })
  expect(web.imageFetch).not.toHaveBeenCalled()
})

test('never silently switches to a paid service or a third-party host on error', async () => {
  const web = mockWeb()
  const fetch = vi.fn().mockRejectedValue(Error('failed'))
  vi.stubGlobal('fetch', fetch)
  await expect(createPhotos(web).download({ ...query, image: other.image })).rejects.toThrow(/未调用/)
  expect(fetch).toHaveBeenCalledOnce()
  expect(web.imageFetch).not.toHaveBeenCalled()
})

test('verify returned file location and byte count after an explicit host fetch', async () => {
  const web = mockWeb()
  const fetch = vi.fn().mockImplementation(jpeg)
  vi.stubGlobal('location', new URL('http://localhost:8080'))
  vi.stubGlobal('fetch', fetch)
  const port = createPhotos(web)
  const result = await port.download(other)
  expect(result.cost).toBe(1)
  expect(result.file.size).toBe(3)
  expect(web.imageFetch).toHaveBeenCalledExactlyOnceWith({ url: other.image, max_bytes: 8388608 })
  web.imageFetch.mockResolvedValueOnce({ ...file, get_url: 'https://example.org/?token=private' })
  await expect(port.download(other)).rejects.toThrow(/消耗 1 额度/)
  expect(fetch).toHaveBeenCalledOnce()
  for (const bytes_size of [2, 4]) {
    web.imageFetch.mockResolvedValueOnce({ ...file, bytes_size })
    await expect(port.download(other)).rejects.toThrow(/无法读取/)
  }
})
