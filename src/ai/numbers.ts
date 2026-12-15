// Compare complete figures, including signs, decimals, dates and common units.
// A substring match would accept "80%" from "180%" or "80" from "80.5".
const figure = /[+\-−]?(?:\p{Nd}{4}[-/年]\p{Nd}{1,2}[-/月]\p{Nd}{1,2}日?|(?:\p{Nd}{1,3}(?:,\p{Nd}{3})+|\p{Nd}+)(?:\.\p{Nd}+)?(?:[eE][+\-]?\p{Nd}+)?(?:[%‰]|万亿|[亿万千百])?)/gu

export function figures(text: string): string[] {
  return text.normalize('NFKC').match(figure) ?? []
}

// A literal outside this selection must still occur zero times in the replacement.
export function preservesLocks(text: string, value: string, locks: string[]): boolean {
  const before = figures(text)
  const after = figures(value)
  for (const literal of locks) {
    if (text.split(literal).length !== value.split(literal).length) return false
    const key = literal.normalize('NFKC')
    const containing = (tokens: string[]) => tokens.filter(t => t.includes(key)).sort().join('|')
    if (containing(before) !== containing(after)) return false
  }
  return true
}
