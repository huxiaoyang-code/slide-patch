import { createRoot } from 'react-dom/client'
import { connectAnna } from './anna'
import './style.css'

// Development entry for checking the host before integrating the editor.
const root = createRoot(document.getElementById('root')!)

function status(state: 'waiting' | 'ready' | 'error', message: string) {
  root.render(
    <main data-host={state}>
      <div className="mark" aria-hidden="true">S</div>
      <h1>SlidePatch</h1>
      <p role="status">{message}</p>
    </main>,
  )
}

status('waiting', '正在连接 Anna…')
connectAnna().then(
  () => status('ready', 'Anna SDK 已连接 · 开发环境就绪'),
  () => status('error', '请在 Anna 应用窗口中重新打开，检查本地开发服务是否运行。'),
)
