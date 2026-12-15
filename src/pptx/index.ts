import type { Project, Slide } from '../contracts'
import { loadArchive } from './archive'
import { generatePptx } from './generate'
import { Parts } from './parts'
import { patchSlide } from './patch'
import { readSlide } from './slide'

export async function openPptx(bytes: Uint8Array): Promise<Project> {
  // Copy before the first await: a caller may reuse or transfer the input.
  if (bytes.byteLength > 64 * 1024 * 1024) throw Error('PPTX 文件超过 64 MiB，请压缩媒体或拆分后导入。')
  const original = new Uint8Array(bytes)
  const parts = new Parts(await loadArchive(original))
  const info = await parts.presentation()
  const slides: Slide[] = []
  for (const path of info.slides) slides.push((await readSlide(parts, path)).slide)
  return { original, deck: { ...info, slides, warnings: [...parts.warnings] } }
}

export async function exportPptx({ original, deck }: Project): Promise<Uint8Array> {
  if (original === undefined) return generatePptx(deck)

  // Re-establish identity and editability from the immutable package, including
  // after a draft reload. Never take a ZIP path or an XML offset from the UI.
  const zip = await loadArchive(original)
  const parts = new Parts(zip)
  const info = await parts.presentation()
  if (deck.width !== info.width || deck.height !== info.height || deck.slides.length !== info.slides.length)
    throw Error('原稿页面数量或尺寸发生变化，请重新导入。')
  let changed = false
  for (const [i, path] of info.slides.entries()) {
    const { raw, nodes, slide } = await readSlide(parts, path)
    const updated = patchSlide(raw, nodes, slide, deck.slides[i])
    if (updated === raw) continue
    const file = zip.file(path)!
    zip.file(path, updated, { createFolders: false, date: file.date, comment: file.comment, compression: 'DEFLATE' })
    changed = true
  }
  if (!changed) return new Uint8Array(original)
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}
