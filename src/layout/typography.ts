// Deterministic estimates in ems. Keep the original string in a single editable
// box and leave actual line breaking to the canvas and PowerPoint.
function advance(char: string): number {
  if (char === '\t') return 2
  if (/[ ilI.,:;'!|]/.test(char)) return 0.36
  if (/[MW@%mw]/.test(char)) return 1
  if (/[A-Z]/.test(char)) return 0.79
  if (/[!-~]/.test(char)) return 0.64
  return 1.05
}

function lines(text: string, width: number): number {
  let count = 1
  let used = 0
  // Keep ordinary English words and numbers together where possible.
  for (const token of text.match(/[a-zA-Z0-9]+(?:[.,][0-9]+)?%?|\r?\n|./gu) ?? []) {
    if (token.endsWith('\n')) {
      count++
      used = 0
      continue
    }
    let length = 0
    for (const char of token) length += advance(char)
    if (used && used + length > width) {
      count++
      used = 0
    }
    // Very long identifiers may require breaking within a word.
    if (length > width) {
      for (const char of token) {
        if (used && used + advance(char) > width) {
          used = 0
          count++
        }
        used += advance(char)
      }
    } else {
      used += length
    }
  }
  return count
}

const lineHeight = 1.4

export function fits(text: string, w: number, h: number, size: number, single = false): boolean {
  const n = lines(text, w / size)
  return (!single || n === 1) && n * size * lineHeight <= h
}

export function textHeight(text: string, w: number, size: number): number {
  return Math.ceil(lines(text, w / size) * size * lineHeight)
}

// Avoid a stray final word or character when a modest reduction can save a
// line. Within the given range, keep the largest size with the fewest lines.
export function compactSize(text: string, w: number, size: number, min: number): number {
  const target = lines(text, w / min)
  while (size > min && lines(text, w / size) > target) size--
  return size
}
