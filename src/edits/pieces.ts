import { check } from './guards'
import type { Fragment } from './text'

// A piece identifies characters by their creator and offset there. The base
// text has id ''. A deletion leaves a zero-width piece at its logical position.
type Piece = { id: string; from: number; size: number }
export type TextPatch = Fragment & { id: string; origins: Piece[] }

const conflict = '文字与其他修改存在依赖冲突，请先处理相关历史记录。'

export function output(patch: TextPatch): Piece {
  return { id: patch.id, from: 0, size: patch.after.length }
}

// Keep markers strictly inside a span, never absorb an adjacent deletion.
// Replacing the entire empty run consumes its existing empty markers.
export function capture(pieces: Piece[], start: number, length: number): Piece[] {
  if (!length) {
    check(start === 0 && pieces.every(p => !p.size), conflict)
    return pieces.slice()
  }
  let offset = 0
  const result: Piece[] = []
  for (const p of pieces) {
    const left = Math.max(0, start - offset)
    const right = Math.min(p.size, start + length - offset)
    if (left < right || (!p.size && start < offset && offset < start + length)) {
      result.push({ id: p.id, from: p.from + left, size: right - left })
    }
    offset += p.size
  }
  check(start >= 0 && start + length <= offset && result.length, conflict)
  return result
}

// Resolve a contiguous run of exact identities, even when the same words
// occur elsewhere. During replay, splice in the new origin at the same time.
export function resolve(pieces: Piece[], expected: Piece[], insert?: Piece): number {
  const head = expected[0]
  const at = pieces.findIndex(p => p.id === head.id && p.from <= head.from &&
    (p.size ? head.from < p.from + p.size : p.from === head.from))
  check(at >= 0, conflict)
  const first = pieces[at]
  const cut = head.from - first.from
  const next: Piece[] = []
  if (cut) next.push({ ...first, size: cut })
  if (insert) next.push(insert)
  for (const [i, want] of expected.entries()) {
    const p = pieces[at + i]
    const skip = i ? 0 : cut
    check(p && p.id === want.id && p.from + skip === want.from &&
      (p.size === 0) === (want.size === 0), conflict)
    const remaining = p.size - skip - want.size
    check(remaining === 0 || (remaining > 0 && i === expected.length - 1), conflict)
    if (remaining) next.push({ id: p.id, from: want.from + want.size, size: remaining })
  }
  const start = pieces.slice(0, at).reduce((n, p) => n + p.size, cut)
  if (insert) pieces.splice(at, expected.length, ...next)
  return start
}

// Replay only provenance for this text box. No copy of the original document is
// required. Omitting undone entries also restores their exact prior origins.
export function rebuild(length: number, active: TextPatch[]) {
  const base = active.reduce((n, p) => n + p.before.length - p.after.length, length)
  check(base >= 0, conflict)
  const pieces: Piece[] = [{ id: '', from: 0, size: base }]
  for (const patch of active) resolve(pieces, patch.origins, output(patch))
  return pieces
}
