import { Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { connectAnna } from './anna'
import { modelCompletion } from './model'
import { createAI } from './ai'
import { createPhotos } from './photos/web'
import * as canvas from './canvas'
import * as edits from './edits'
import * as layout from './layout'
import type { PptxPort } from './contracts'
import { Studio } from './studio'
import { example } from './example'
import { createDrafts, createHostDrafts } from './drafts'
import { download } from './download'
import './style.css'

class Boundary extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed
      ? <main className="connection" role="alert">无法显示文稿。请重新打开应用，恢复最近一次保存的草稿。</main>
      : this.props.children
  }
}

const pptx: PptxPort = {
  openPptx: async bytes => (await import('./pptx')).openPptx(bytes),
  exportPptx: async project => (await import('./pptx')).exportPptx(project),
}

const root = createRoot(document.getElementById('root')!)
root.render(<main className="connection" role="status" data-host="waiting">正在连接 Anna…</main>)
connectAnna().then(anna => {
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
  const drafts = local ? createDrafts('slide-patch:dev') : createHostDrafts(anna.storage)
  const ai = createAI(modelCompletion(anna.llm), usage => {
    // Only report metering to the offline / staging development harness.
    if (local) console.info('SlidePatch usage', JSON.stringify(usage))
  })
  root.render(
    <Boundary>
      <main data-host="ready">
      <Studio {...{ ai, canvas, drafts, edits, layout, pptx, download, example }}
        photos={anna.web && createPhotos(anna.web)} />
      </main>
    </Boundary>,
  )
}).catch(() => {
  root.render(<main data-host="error" className="connection" role="alert">
    未连接到 Anna。请在 Anna 应用窗口中重新打开 SlidePatch。
  </main>)
})
