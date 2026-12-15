// node tests/integration/drafts.browser.mjs (optionally set SLIDEPATCH_FIXTURE to external-20.pptx).
// Only the host's opaque account key is mocked. The iframe, Chromium IndexedDB and OOXML are real.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { chromium } from '@playwright/test'
import { createServer as createVite } from 'vite'

const fixture = process.env.SLIDEPATCH_FIXTURE
const input = fixture && (await readFile(fixture)).toString('base64')
const vite = await createVite({
  configFile: false, cacheDir: 'node_modules/.vite-drafts',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { include: ['jszip', 'pptxgenjs'] },
})
const server = createServer(vite.middlewares)
let browser
try {
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ channel: process.env.SLIDEPATCH_BROWSER || 'chrome', headless: true })
  const page = await browser.newPage()
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    const html = body => route.fulfill({ contentType: 'text/html', body })
    if (url.pathname === '/') return html('<iframe sandbox="allow-scripts allow-same-origin" src="/frame"></iframe>')
    if (url.pathname === '/frame') return html('<!doctype html><title>Draft test</title>')
    return route.continue()
  })
  const frame = () => page.frame({ url: origin + '/frame' })
  await page.goto(origin)
  const saved = await frame().evaluate(async input => {
    const { createHostDrafts } = await import('/src/drafts.ts')
    const { openPptx, exportPptx } = await import('/src/pptx/index.ts')
    const { sampleState, phrase, prefix, shorter } = await import('/tests/shared/sample.ts')
    const { newDraft, authorize, toggleLock } = await import('/src/studio/review.ts')
    const { apply } = await import('/src/edits/index.ts')
    const bytes = input ? Uint8Array.from(atob(input), c => c.charCodeAt(0)) : await exportPptx({ deck: sampleState().deck })
    const draft = newDraft(await openPptx(bytes))
    const slide = draft.state.deck.slides[input ? 7 : 0]
    const text = slide.shapes.find(s => s.name === (input ? 'SP_CASE_08_EDIT' : '正文'))
    const target = { slideId: slide.id, shapeId: text.id }
    draft.slideId = slide.id
    const state = toggleLock(draft.state, { ...target, kind: 'literal', value: '80%' })
    const range = { start: prefix.length, end: prefix.length + phrase.length }
    const scope = authorize(state, [{ ...target, range }], 'text')
    const result = apply(state, { scope, changes: [{ grantId: scope.grants[0].id, value: shorter }] }, '精简')
    if (!result.ok) throw Error(result.reason)
    draft.state = result.state

    const writes = []
    const drafts = createHostDrafts({
      async get() { return writes.length ? { exists: true, value: writes[0].value } : { exists: false } },
      async set(record) { writes.push(record) },
    })
    if ((await drafts.list()).length || writes.length) throw Error('只读时不应生成账号标识')
    const other = newDraft({ deck: sampleState().deck })
    other.updatedAt = draft.updatedAt - 1
    await Promise.all([drafts.save(draft), drafts.save(other)])
    // If cloning the full record fails the preceding metadata write must also roll back.
    const failed = await drafts.save({ ...draft, title: '不应保存', bad: () => {} }).then(() => '', e => e.message)
    draft.original.fill(0)
    return { id: draft.id, title: draft.title, slideId: slide.id, target, writes, failed }
  }, input)
  assert.equal(saved.writes.length, 1)
  assert.deepEqual(Object.keys(saved.writes[0]).sort(), ['key', 'value'])
  assert.match(saved.writes[0].value, /^[0-9a-f-]{36}$/)
  assert.match(saved.failed, /未保存/)

  await page.reload()
  const result = await frame().evaluate(async saved => {
    const { createHostDrafts } = await import('/src/drafts.ts')
    const { openPptx, exportPptx } = await import('/src/pptx/index.ts')
    const { undo, redo } = await import('/src/edits/index.ts')
    const { shorter } = await import('/tests/shared/sample.ts')
    const connect = value => createHostDrafts({
      async get() { return { exists: true, value } },
      async set() { throw Error('重新打开时不应覆盖宿主标识') },
    })
    const other = connect(crypto.randomUUID())
    if ((await other.list()).length || await other.load(saved.id).then(() => true, () => false)) throw Error('账号隔离失败')
    const drafts = connect(saved.writes[0].value)
    const recent = await drafts.list()
    const { state, original, slideId } = await drafts.load(saved.id)
    if (!(original instanceof Uint8Array) || original[0] !== 80 || original[1] !== 75) throw Error('导入原件损坏')
    const entry = state.history[0]
    const restored = undo(state, entry.id)
    if (!restored.ok) throw Error(restored.reason)
    const originalBytes = await exportPptx({ original, deck: restored.state.deck })
    if (originalBytes.length !== original.length || !originalBytes.every((b, i) => b === original[i])) throw Error('撤销后原件不一致')
    const again = redo(restored.state, entry.id)
    if (!again.ok) throw Error(again.reason)
    const project = await openPptx(await exportPptx({ original, deck: again.state.deck }))
    const slide = project.deck.slides.find(s => s.id === slideId)
    const runs = slide.shapes.find(s => s.id === saved.target.shapeId).paragraphs[0].runs
    if (runs[1].text !== shorter || runs[2].text !== '80%') throw Error('重新导出文字不符')
    return { slideId, recent, locks: state.locks, pages: project.deck.slides.length }
  }, saved)
  assert.equal(result.recent.length, 2)
  assert.deepEqual(Object.keys(result.recent[0]).sort(), ['id', 'title', 'updatedAt'])
  assert.equal(result.recent[0].id, saved.id)
  assert.equal(result.recent[0].title, saved.title)
  assert.equal(result.slideId, saved.slideId)
  assert.deepEqual(result.locks, [{ ...saved.target, kind: 'literal', value: '80%' }])
  assert.equal(result.pages, input ? 20 : 2)
  console.log('PASS', browser.version(), result.pages, 'slides: import → lock → edit → save → failed update → reload → undo → redo → export')
} finally {
  await browser?.close()
  server.close()
  await vite.close()
}
