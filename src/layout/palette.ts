import type { ThemeId } from '../contracts'

const defaults = {
  light: {
    background: '#FAF9F3', ink: '#112E27', body: '#39534C', accent: '#006549',
    rule: '#B8CCC3', mid: '#5BC69D', pale: '#D7EDE2',
  },
  dark: {
    background: '#081529', ink: '#F4FAFF', body: '#C0D3EA', accent: '#56EAF1',
    rule: '#315374', mid: '#187CAC', pale: '#113359',
  },
}

const black = '#000000'
const white = '#FFFFFF'

function channels(color: string) {
  return [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16))
}

function mix(from: string, to: string, amount: number) {
  const end = channels(to)
  return '#' + channels(from).map((start, i) =>
    Math.round(start + (end[i] - start) * amount).toString(16).padStart(2, '0')).join('').toUpperCase()
}

function luminance(color: string) {
  const [r, g, b] = channels(color).map(channel => {
    const n = channel / 255
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a: string, b: string) {
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

// Move only as far toward white or black as needed, checking rounded sRGB values.
function visible(color: string, surface: string, toward: string, ratio: number) {
  if (contrast(color, surface) >= ratio) return color
  let low = 0
  let high = 1
  for (let i = 0; i < 8; i++) {
    const t = (low + high) / 2
    if (contrast(mix(color, toward, t), surface) >= ratio) high = t
    else low = t
  }
  return mix(color, toward, high)
}

export function palette(theme: ThemeId) {
  if (typeof theme === 'string') {
    const base = defaults[theme]
    return { ...base, accentText: base.accent, marker: base.accent, onAccent: base.background, cutout: base.background }
  }
  if (!/^#[0-9a-f]{6}$/i.test(theme.accent)) throw Error('主色请使用 #RRGGBB 格式。')
  const accent = theme.accent.toUpperCase()
  const dark = theme.mode === 'dark'
  const toward = dark ? white : black
  const background = mix(dark ? '#111216' : '#FFFDF9', accent, dark ? 0.05 : 0.03)
  const ink = mix(dark ? '#FAFAFA' : '#191817', accent, 0.06)
  const body = mix(dark ? '#D4D4D6' : '#454443', accent, 0.12)

  // The exact accent sits over pale and mid in the cover artwork. Separate
  // neighbouring tones when a very light or very dark accent would blend in.
  const tone = visible(accent, background, toward, 4.5)
  const strength = contrast(accent, background)
  const tint = mix(background, tone, dark ? 0.2 : 0.1)
  const pale = contrast(tint, accent) < 1.2 ? mix(background, tone, 0.44) : tint
  const rule = mix(background, tone, 0.34)
  let mid = mix(background, tone, 0.62)
  if (contrast(mid, accent) < 1.25) mid = strength >= 3 ? mix(background, tone, 0.46) : tone
  const marker = visible(accent, background, toward, 3)
  const cutout = strength < 1.5 ? mid : background

  // The comparison layout places its first label on pale and its second on the raw accent.
  const accentText = visible(accent, pale, toward, 4.5)
  const onAccent = contrast(accent, black) > contrast(accent, white) ? black : white
  return { background, ink, body, accent, rule, mid, pale, accentText, onAccent, marker, cutout }
}

export type Palette = ReturnType<typeof palette>
export type PaletteRole = keyof Palette
