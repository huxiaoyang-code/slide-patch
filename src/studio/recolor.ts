import type { Draft, EditState, Grant, HistoryEntry, Proposal, Shape, ThemeId } from '../contracts'
import { palette } from '../layout/palette'
import { protectedBy } from './review'

type Role = keyof ReturnType<typeof palette>
type ThemeChange = NonNullable<HistoryEntry['themeChange']>

// Pre-palette drafts used just two known backgrounds. Limit inference to
// SlidePatch's own generated deck structure and never touch imported OOXML.
export function editableState({ state, original }: Draft): EditState {
  const deck = state.deck
  if (original || deck.theme) return state
  const theme = (['light', 'dark'] as const).find(mode => deck.slides.every((slide, i) =>
    slide.background === palette(mode).background && slide.id === 's' + (i + 1) &&
    slide.shapes.every(shape => !shape.source && shape.id.startsWith(slide.id + '-'))))
  if (!theme) return state
  const colors = palette(theme)
  const migrate = (shape: Shape): Shape => {
    const value = shape.kind === 'text' ? shape.font.color : shape.fill
    const base: Role[] = ['background', 'ink', 'body', 'accent', 'rule', 'mid', 'pale']
    let role: Role | undefined = base.find(key => colors[key] === value)
    if (role === 'background' && /-(hole|orbit3)$/.test(shape.id)) role = 'cutout'
    if (role === 'accent' && /-(mark2|accent|bullet\d+|dot\d+|start\d+)$/.test(shape.id)) role = 'marker'
    if (shape.kind === 'text' && value === colors.accent) role = 'accentText'
    if (shape.kind === 'text' && value === colors.background) role = 'onAccent'
    return role ? { ...shape, paletteRole: role } : shape
  }
  return { ...state, deck: { ...deck, theme, slides: deck.slides.map(slide => ({
    ...slide, shapes: slide.shapes.map(migrate),
  })) } }
}

export function colorChanges(state: EditState, after: ThemeId, page: number) {
  const before = state.deck.theme!
  const from = palette(before)
  const to = palette(after)
  const themeChange: ThemeChange = {
    before, after, beforeBackground: from.background, afterBackground: to.background,
  }
  const proposal: Proposal = { scope: { revision: state.revision, grants: [] }, changes: [] }
  // An explicit color override stays independent, even if it happens to match
  // one of the colors in a later palette.
  const manuallyColored = new Set<string>()
  for (const entry of state.history) {
    if (entry.undone || entry.themeChange) continue
    for (const { target, field } of entry.scope.grants) {
      if (field === 'fill' || field === 'color') manuallyColored.add(target.slideId + '/' + target.shapeId)
    }
  }
  let skipped = 0
  const preview = { ...state.deck.slides[page], background: to.background, shapes: [] as Shape[] }
  for (const [i, slide] of state.deck.slides.entries()) {
    for (const shape of slide.shapes) {
      if (shape.kind === 'readonly' && shape.previewKind === 'generated-photo') {
        if (i === page) preview.shapes.push(shape)
        continue
      }
      const role = shape.paletteRole as Role | undefined
      const field = shape.kind === 'text' ? 'color' : 'fill'
      const target = { slideId: slide.id, shapeId: shape.id }
      const current = shape.kind === 'text' ? shape.font.color : shape.fill
      let display = shape
      if (!role || !Object.hasOwn(to, role) || current !== from[role] ||
          !shape.editable.includes(field) || protectedBy(state, target, field) ||
          manuallyColored.has(slide.id + '/' + shape.id) ||
          (shape.kind === 'text' && shape.paragraphs.some(p => p.runs.some(r => !!r.style?.color)))) {
        skipped++
      } else if (current !== to[role]) {
        const grant: Grant = { id: 'palette-' + proposal.changes.length, target, field }
        proposal.scope.grants.push(grant)
        proposal.changes.push({ grantId: grant.id, value: to[role] })
        if (i === page) display = shape.kind === 'text'
          ? { ...shape, font: { ...shape.font, color: to[role] } }
          : { ...shape, fill: to[role] }
      }
      if (i === page) preview.shapes.push(display)
    }
  }
  return { themeChange, proposal, preview, skipped }
}
