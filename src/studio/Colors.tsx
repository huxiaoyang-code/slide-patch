import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, X } from 'lucide-react'
import type { CanvasPort, EditPort, EditState, ThemeId, ThemeMode } from '../contracts'
import { palette } from '../layout/palette'
import { colorHint, presetColors } from './colorHint'
import { colorChanges } from './recolor'
import { errorMessage } from './review'
import c from './colors.module.css'
import s from './studio.module.css'

const modeOf = (theme: ThemeId) => typeof theme === 'string' ? theme : theme.mode

export function useColors(initial: ThemeId, brief = '') {
  const hint = useMemo(() => colorHint(brief), [brief])
  const [manual, setManual] = useState<string>()
  const [background, setBackground] = useState<ThemeMode>()
  const mode = background ?? hint.mode ?? modeOf(initial)
  const original = typeof initial === 'string'
    ? mode === initial ? undefined : palette(initial).accent
    : initial.accent
  const raw = manual ?? hint.accent ?? original
  const valid = raw === undefined || /^#?[0-9a-f]{6}$/i.test(raw)
  const accent = raw && valid ? '#' + raw.replace(/^#/, '').toUpperCase() : undefined
  const theme: ThemeId = accent && !(typeof initial === 'string' && mode === initial &&
    accent === palette(initial).accent) ? { mode, accent } : mode
  const base = palette(theme)
  const color = base.accent
  const label = presetColors.find(item => item.hex === color)?.name ?? color
  function reset() {
    setManual(undefined)
    setBackground(undefined)
  }
  return { theme, mode, label, hint, valid, color, base, manual, setManual, background, setBackground, reset }
}

type Choice = ReturnType<typeof useColors>

export function ColorPicker({ choice, creating }: { choice: Choice; creating?: boolean }) {
  const { mode, label, hint, valid, color, base, manual, setManual, background, setBackground, reset } = choice
  const changed = manual !== undefined || background !== undefined
  const auto = hint.accent || hint.mode
  return <div className={c.picker} role="group" aria-label="文稿配色">
    <div className={c.header}>
      <strong>主色</strong>
      {valid && <span className={c.current} style={{ color: base.ink, background: base.background }}>
        <i style={{ background: color }} />{label}
      </span>}
      <div className={c.modes} role="group" aria-label="背景明暗">
        {(['light', 'dark'] as const).map(id =>
          <button type="button" key={id} onClick={() => setBackground(id)} aria-pressed={mode === id}>
            {id === 'light' ? '浅底' : '深底'}
          </button>)}
      </div>
    </div>
    <div className={c.row}>
      <div className={c.presets}>
        {presetColors.map(({ name, hex }) => <button type="button" key={hex}
          className={c.swatch} title={name + ' ' + hex} style={{ background: hex }}
          aria-label={name} aria-pressed={valid && color === hex} onClick={() => setManual(hex)}>
          {valid && color === hex && <Check strokeWidth={3} />}
        </button>)}
      </div>
      <div className={c.custom}>
        <input type="color" aria-label="自定义主色" title="打开取色器" value={color.toLowerCase()}
          onChange={e => setManual(e.target.value.toUpperCase())} />
        <input type="text" aria-label="主色 HEX 色值" aria-invalid={!valid} placeholder="#C62828"
          value={manual ?? color} spellCheck={false} autoComplete="off" onFocus={e => e.target.select()}
          onChange={e => setManual(e.target.value.trim())}
          onBlur={() => { if (manual !== undefined && valid) setManual(color) }} />
      </div>
    </div>
    <div className={c.note}>
      {!valid ? <small role="alert">请输入 6 位十六进制色值，如 #C62828。</small>
        : <small>{creating && auto && !changed ? '已按描述匹配配色。' : ''}
          {creating && !changed && !auto ? '可在描述里写“红色系”，也可选色或输入色值。'
            : valid && base.accentText !== color ? '强调文字会调整明暗，保证清晰。'
            : creating && changed ? '使用手选配色。' : ''}</small>}
      {changed && <button type="button" onClick={reset}>{creating ? '按描述配色' : '恢复原配色'}</button>}
    </div>
  </div>
}

type DialogProps = {
  state: EditState
  page: number
  recolor: NonNullable<EditPort['recolor']>
  Thumbnail: CanvasPort['Thumbnail']
  close(): void
  apply(state: EditState): void
}

export function ColorDialog({ state, page, recolor, Thumbnail, close, apply }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  const { deck } = state
  const choice = useColors(deck.theme!)
  const { proposal, preview, skipped, themeChange } = colorChanges(state, choice.theme, page)
  useEffect(() => { dialog.current?.showModal() }, [])

  function confirm() {
    try {
      const result = recolor(state, proposal, themeChange)
      if (!result.ok) return setError(result.reason)
      apply(result.state)
    } catch (e) { setError(errorMessage(e)) }
  }

  return <dialog ref={dialog} className={c.dialog} aria-label="整稿配色" onClose={close}>
    <div className={c.header}>
      <h2>整稿配色</h2><small>第 {page + 1} 页预览</small>
      <button className={s.icon} aria-label="关闭配色" onClick={close}><X /></button>
    </div>
    <div className={c.preview}>
      <Thumbnail width={deck.width} height={deck.height} slide={preview} />
    </div>
    <ColorPicker choice={choice} />
    <p className={s.muted}>只更新配色，保留文字和位置。可撤销，不消耗 AI 额度。</p>
    {skipped > 0 && <p className={s.warning}>有 {skipped} 个对象锁定了样式、单独设过颜色或不支持换色，将保留原色。请检查与新背景的对比度。</p>}
    {error && <p role="alert" className={s.error}>{error}</p>}
    <div className={c.actions}>
      <button className={s.outline} onClick={close}>取消</button>
      <button className={s.primary} onClick={confirm} disabled={!choice.valid || !proposal.changes.length}>
        应用到全部 {deck.slides.length} 页
      </button>
    </div>
  </dialog>
}
