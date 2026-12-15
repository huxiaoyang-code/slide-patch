// node tests/sources/pdf.browser.mjs — synthetic files, no network, no application bundle writes.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { build } from 'vite'

// An ASCII PDF with a predefined Chinese character map, no embedded ToUnicode.
// Repeat a single content stream to exercise page and text budgets cheaply.
function pdf(content, pages = 1, encrypted = false) {
  const ids = Array.from({ length: pages }, (_, i) => (i + 7) + ' 0 R')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' + pages + ' /Kids [' + ids.join(' ') + '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [5 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> >>',
    '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream',
    ...ids.map(() => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 6 0 R >>'),
  ]
  const zero = '<' + '0'.repeat(64) + '>'
  if (encrypted) objects.push('<< /Filter /Standard /V 1 /R 2 /O ' + zero + ' /U ' + zero + ' /P -4 >>')
  let data = '%PDF-1.4\n'
  const offsets = ['0000000000 65535 f ']
  for (const [i, body] of objects.entries()) {
    offsets.push(String(data.length).padStart(10, '0') + ' 00000 n ')
    data += (i + 1) + ' 0 obj\n' + body + '\nendobj\n'
  }
  const start = data.length
  const encryption = encrypted ? '/Encrypt ' + objects.length + ' 0 R /ID [' + zero + zero + ']' : ''
  return data + 'xref\n0 ' + offsets.length + '\n' + offsets.join('\n') +
    '\ntrailer\n<< /Size ' + offsets.length + ' /Root 1 0 R ' + encryption + ' >>\nstartxref\n' + start + '\n%%EOF'
}

// Reproduce Vite's relative asset paths and CSP using an in-memory build of this module alone.
const { output } = await build({
  configFile: false, base: './', logLevel: 'warn',
  build: {
    write: false, emptyOutDir: false,
    rolldownOptions: { input: 'src/sources/pdf.ts', preserveEntrySignatures: 'strict' },
  },
})
assert(output.every(file => file.fileName.endsWith('.js')))
const entry = output.find(f => f.exports?.includes('readPdf')).fileName
const origin = 'http://localhost'
const browser = await chromium.launch({ channel: process.env.SLIDEPATCH_BROWSER || 'chrome', headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.href === origin + '/') return route.fulfill({
      contentType: 'text/html', body: '<!doctype html><title>PDF test</title>',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; worker-src 'self'" },
    })
    const file = output.find(f => url.href === origin + '/' + f.fileName)
    if (file) return route.fulfill({ contentType: 'application/javascript', body: file.code ?? file.source })
    errors.push('Unexpected network request')
    return route.abort()
  })
  await page.goto(origin)
  const read = (data, cancel = false) => page.evaluate(async ({ entry, data, cancel }) => {
    const { readPdf } = await import('/' + entry)
    const controller = new AbortController()
    const result = readPdf(new File([data], 'private.pdf'), controller.signal)
    if (cancel) setTimeout(() => controller.abort(), 0)
    return result.catch(e => 'ERROR: ' + e.message)
  }, { entry, data, cancel })
  const stream = 'BT /F2 18 Tf 30 700 Td <95E85E9753477EA7> Tj /F1 12 Tf 0 -30 Td (Rollout 80%) Tj ET'
  assert.equal(await read(pdf(stream, 2)), '门店升级\nRollout 80%\n门店升级\nRollout 80%')
  assert.match(await read(pdf('')), /^ERROR: .*扫描版/)
  assert.match(await read(pdf(stream, 121)), /^ERROR: .*120 页/)
  assert.match(await read(pdf('BT /F1 0.05 Tf 20 700 Td (' + 'a'.repeat(5000) + ') Tj ET', 55)), /^ERROR: .*文字过多/)
  assert.match(await read(pdf(stream, 1, true)), /^ERROR: .*加密/)
  assert.match(await read('%PDF-1.4\nprivate.pdf'), /^ERROR: 无法解析 PDF/)
  assert.match(await read('private.pdf'), /^ERROR: 文件不是有效的 PDF/)
  assert.match(await read(pdf(stream, 100), true), /^ERROR: .*取消读取/)
  assert.equal(await read(pdf(stream)), '门店升级\nRollout 80%')
  assert.deepEqual(errors, [])
  console.log('PASS', browser.version(), 'offline PDF: Chinese and English, pages, no text, limits, encrypted, damaged, cancel, retry')
} finally {
  await browser.close()
}
