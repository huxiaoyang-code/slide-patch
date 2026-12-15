import type { ThemeMode } from '../contracts'

const colors = [
  ['红色', 'red', '#C62828', '中国红', '中国红色'],
  ['橙色', 'orange', '#C45113'],
  ['金色', 'gold', '#946600'],
  ['绿色', 'green', '#006549'],
  ['青色', 'teal', '#007879'],
  ['蓝色', 'blue', '#245CB5', '蓝底'],
  ['紫色', 'purple', '#7042AA'],
  ['粉色', 'pink', '#B63870'],
]

export const presetColors = colors.map(([name, , hex]) => ({ name: name + '系', hex }))

const accents = new Map<string, string>([
  ['酒红', '#8B243B'], ['酒红色', '#8B243B'],
  ['深红', '#991B1B'], ['深红色', '#991B1B'],
])
for (const [name, english, hex, ...aliases] of colors) {
  for (const word of [name, english, ...aliases]) accents.set(word, hex)
}
const modes = new Map<string, ThemeMode>([
  ['深色', 'dark'], ['浅色', 'light'], ['dark', 'dark'], ['light', 'light'],
  ['深底', 'dark'], ['浅底', 'light'],
])
// Match 酒红色 before 酒红 so the following design cue stays intact.
const names = [...accents.keys(), ...modes.keys()].sort((a, b) => b.length - a.length)
const words = new RegExp([
  '#[a-f0-9]{6}\\b',
  ...names.map(word => /^[a-z]/.test(word) ? '\\b' + word + '\\b' : word),
].join('|'), 'g')

// A colour can describe the subject (红色旅游, green energy). Look for design cues.
function isDesignRequest(before: string, after: string) {
  if (/(?:主色调?|主题色|配色|\b(?:accent|colou?r))\s*(?:为|是|用|设置为|[:：=]|is)?$/.test(before)) return true
  if (/^(?:系|调|主题|配色|风格|为主|(?:作为|做)主色|(?:的)?(?:ppt|幻灯片|演示文稿))/.test(after)) return true
  if (/^(?:-?themed?|palette|accents?|colou?r scheme|slides?|presentation)\b/.test(after)) return true
  return /(?:做|制作|生成|设计)(?:一[个份套])?$/.test(before) && /^的.*(?:ppt|幻灯片|演示文稿)/.test(after)
}

type Hint = { accent?: string; mode?: ThemeMode }

/** Read only the user's brief. Leave unspecified settings to the theme controls. */
export function colorHint(text: string): Hint {
  const hint: Hint = {}
  for (const clause of text.toLowerCase().split(/[，。！？；,.!?;\n]/)) {
    let end = 0
    for (const match of clause.matchAll(words)) {
      const word = match[0]
      const before = clause.slice(end, match.index).trim()
      end = match.index + word.length
      const after = clause.slice(end).trimStart()
      if (/不要|不想|不需要|(?:不|别)[使采]?用|避免|禁止|\b(?:not|no|avoid|without|don't|don’t)\b/.test(before)) continue

      const requested = clause.trim() === word || word === '蓝底' ||
        (/(?:用|选|改成|改为|换成|\buse)$/.test(before) && /^(?:$|(?:as|with|and|for)\b)/.test(after))
      const mode = modes.get(word)
      if (mode) {
        if (requested || /^(?:背景|主题|模式|底色|(?:background|theme|mode)\b)/.test(after)) hint.mode = mode
      } else if (requested || isDesignRequest(before, after)) {
        hint.accent = accents.get(word) ?? word.toUpperCase()
      }
    }
  }
  return hint
}
