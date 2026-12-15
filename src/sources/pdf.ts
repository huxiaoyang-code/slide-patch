import { getDocument, PasswordException, PDFWorker, VerbosityLevel } from 'pdfjs-dist'
import type { TextContent } from 'pdfjs-dist/types/src/display/api'
import LocalWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker'

// Some Chinese PDFs rely on predefined character maps instead of a Unicode table.
// Keep these in this lazy chunk: Anna cannot serve standalone .bcmap files.
const maps = import.meta.glob<string>(
  '/node_modules/pdfjs-dist/cmaps/{Adobe-GB1-UCS2,Adobe-CNS1-UCS2,GB*,UniGB*,B5*,CNS*,ETen*,UniCNS*}.bcmap',
  { import: 'default', query: '?url&inline', eager: true, exhaustive: true },
)
class LocalMaps {
  async fetch({ kind, filename }: { kind: string; filename: string }) {
    const data = maps['/node_modules/pdfjs-dist/cmaps/' + filename]
    if (kind !== 'cMapUrl' || !data?.startsWith('data:')) throw new Error('Unavailable PDF resource')
    return Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), c => c.charCodeAt(0))
  }
}

class PdfError extends Error {}

async function extract(data: Uint8Array, worker: PDFWorker) {
  // Text streams only. Never invoke the viewer, embedded actions, XFA or the renderer.
  const task = getDocument({
    data, worker, useWorkerFetch: false, BinaryDataFactory: LocalMaps,
    enableXfa: false, useWasm: false, disableFontFace: true, disableWorkerRendering: true,
    stopAtErrors: true, verbosity: VerbosityLevel.ERRORS,
  })
  try {
    const doc = await task.promise
    if (doc.numPages > 120) throw new PdfError('PDF 超过 120 页，请拆分后添加。')
    let text = ''
    let count = 0
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const stream: ReadableStream<TextContent> = page.streamTextContent()
      const reader = stream.getReader()
      try {
        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          for (const item of value.items) {
            if (!('str' in item)) continue
            if (++count > 250_000 || text.length + item.str.length > 250_000) {
              throw new PdfError('PDF 文字过多，请拆分后添加。')
            }
            text += item.str + (item.hasEOL ? '\n' : '')
          }
        }
        text += '\n'
      } finally {
        reader.releaseLock()
        page.cleanup()
      }
    }
    if (!text.trim()) throw new PdfError('未提取到文字，扫描版 PDF 请先进行文字识别。')
    return text.trim()
  } finally {
    await task.destroy()
  }
}

export async function readPdf(file: File, signal?: AbortSignal): Promise<string> {
  let port: Worker | undefined
  let worker: PDFWorker | undefined
  let timer: number | undefined
  let cancel: (() => void) | undefined
  const canceled = new PdfError('已取消读取 PDF。')
  try {
    if (signal?.aborted) throw canceled
    const data = new Uint8Array(await file.arrayBuffer())
    if (signal?.aborted) throw canceled
    if (!new TextDecoder().decode(data.subarray(0, 1024)).includes('%PDF-')) {
      throw new PdfError('文件不是有效的 PDF。')
    }
    // A dedicated, disposable worker keeps even a stalled parser off the UI thread.
    port = new LocalWorker()
    worker = PDFWorker.create({ port, verbosity: VerbosityLevel.ERRORS })
    const watchdog = new Promise<never>((_, reject) => {
      cancel = () => reject(canceled)
      signal?.addEventListener('abort', cancel, { once: true })
      timer = window.setTimeout(() => reject(new PdfError('PDF 解析超时，请拆分后添加。')), 20_000)
      port?.addEventListener('error', e => {
        e.preventDefault()
        reject(new PdfError('无法加载 PDF 解析器，请刷新后重试。'))
      }, { once: true })
    })
    return await Promise.race([extract(data, worker), watchdog])
  } catch (error) {
    if (error instanceof PdfError) throw error
    if (error instanceof PasswordException) throw new Error('PDF 已加密，请先解除密码保护。')
    throw new Error('无法解析 PDF，请检查文件是否完整或改用文本文件。')
  } finally {
    if (cancel) signal?.removeEventListener('abort', cancel)
    window.clearTimeout(timer)
    worker?.destroy()
    port?.terminate()
  }
}
