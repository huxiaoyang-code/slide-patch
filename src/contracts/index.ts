/** SlidePatch v1. Plain data except the injected ports. Use import type. */
import type { ComponentType } from 'react'

// All lengths including font size are in pt. Colors use #RRGGBB.
export type Box = { x: number; y: number; w: number; h: number }
export type Font = { fontSize: number; color: string; bold: boolean; fontFamily?: string }
export type Align = 'left' | 'center' | 'right'
export type Run = { text: string; style?: Partial<Font> }
export type Paragraph = { runs: Run[]; align?: Align }
export type FieldValues = {
  text: string; fontSize: number; color: string; bold: boolean
  align: Align; x: number; y: number; w: number; h: number; rotation: number; fill: string
}
export type Field = keyof FieldValues
export type Shape = Box & {
  id: string; name: string; editable: Field[]; fill?: string; rotation?: number
  // Present only on generated shapes. A theme change never replaces text or geometry.
  paletteRole?: string
  // The PPTX reader owns the opaque source mapping. Keep it JSON-serializable.
  source?: Record<string, unknown>
} & (
  | { kind: 'text'; paragraphs: Paragraph[]; font: Font; align: Align;
      padding?: [number, number, number, number]; vertical?: 'top' | 'middle' | 'bottom'; noWrap?: boolean }
  | { kind: 'rect' | 'ellipse'; geometry?: 'triangle' | 'roundRect' | 'chevron' | 'diamond' | 'rightArrow' | 'line'; opacity?: number }
  | { kind: 'readonly'; reason: string; previewDataUrl?: string; previewKind?: 'generated-table' | 'generated-photo' | 'imported-photo'; crop?: Box }
)
export type Slide = { id: string; background: string; shapes: Shape[] }
export type PhotoSource = { page: number; url: string; title: string; license?: string }
export type Deck = {
  title: string; width: number; height: number; slides: Slide[]; warnings: string[]; theme?: ThemeId
  photoSources?: PhotoSource[]
}
export type Project = { deck: Deck; original?: Uint8Array }

// 01 · imported files always retain the original bytes.
export interface PptxPort {
  openPptx(bytes: Uint8Array): Promise<Project>
  exportPptx(project: Project): Promise<Uint8Array>
}

// 02 · slide + shape locate the object. UTF-16 offsets [start, end) refer to
// concatenated runs, with a single LF between paragraphs and no trailing LF.
export type Target = { slideId: string; shapeId: string }
export type Selection = Target & { range?: { start: number; end: number } }
export type Lock = Target & { kind: 'all' | 'content' | 'style' | 'position' }
  | (Target & { kind: 'literal'; value: string })
export type Grant = { id: string; target: Selection; field: Field; formatPolicy?: 'useFirstRun' }
export type Scope = { revision: number; grants: Grant[]; pageDesign?: string }
export type Change = { grantId: string; value: string | number | boolean }
export type Structural = { slideId: string; add: Shape[]; remove: string[]; order?: string[]; background?: string }
export type Proposal = { scope: Scope; changes: Change[]; structural?: Structural }
export type HistoryEntry = {
  id: string; label: string; undone: boolean; changes: Change[]; scope: Scope
  themeChange?: { before: ThemeId; after: ThemeId; beforeBackground: string; afterBackground: string }
  // Engine-owned, serializable inverse data.
  inverse: unknown
}
export type EditState = { deck: Deck; revision: number; locks: Lock[]; history: HistoryEntry[] }
export type EditResult = { ok: true; state: EditState } | { ok: false; reason: string; code?: 'mixed-format' }
export interface EditPort {
  preview(state: EditState, proposal: Proposal): EditResult
  apply(state: EditState, proposal: Proposal, label: string): EditResult
  recolor?(state: EditState, proposal: Proposal, themeChange: NonNullable<HistoryEntry['themeChange']>): EditResult
  undo(state: EditState, entryId: string): EditResult
  redo(state: EditState, entryId: string): EditResult
}

// 03 · controlled components, no deck mutations.
export type FrameProps = Pick<Deck, 'width' | 'height'> & { slide: Slide }
export type CanvasProps = FrameProps & {
  selection: Selection[]; locks: Lock[]
  onSelect(next: Selection[]): void
  onRequestAI(next: Selection[]): void
  externalToolbar?: boolean
  onOverflow?(shapeIds: string[]): void
}
export type CanvasPort = {
  SlideCanvas: ComponentType<CanvasProps>; Thumbnail: ComponentType<FrameProps>
}

// 04 → 05 · data before layout. A metric is sourced from user material.
export type PageKind = 'cover' | 'points' | 'comparison' | 'metrics' | 'timeline' | 'summary'
export type PageItem = { label: string; detail: string; value?: string }
// Only the approved descriptions and temporary IDs travel to the model.
export type PhotoGuide = {
  choices: { id: string; description: string }[]
  fixedPages: number[]
}
// Binary photos are attached locally after the user settles the final page order.
export type SlidePhoto = { dataUrl: string; width: number; height: number }
export type PagePlan = { kind: PageKind; title: string; subtitle?: string; items: PageItem[]; photoId?: string; photo?: SlidePhoto; imageQuery?: string }
export type Plan = { title: string; pages: PagePlan[] }
export type GenerateRequest = {
  // With sources, material is the brief. Only the selected text excerpts supply facts.
  material: string; audience: string; pageCount: number; sources?: string[]; photoGuide?: PhotoGuide
  autoPhotos?: boolean
}
// Client-only controls. Never include signals, callbacks or full drafts in model requests.
export type Effort = 'low' | 'medium' | 'high'
export type ThinkingMode = 'default' | 'off' | Effort
export type ModelScene = 'generate' | 'rewrite' | 'vision'
// Empty name follows Anna. Neither preferences nor reports are part of the draft.
export type ModelChoice = { modelName: string; thinking: ThinkingMode }
export type ModelInfo = {
  modelName: string; displayName: string; isUserPreferred: boolean
  vision?: boolean; structured?: boolean; contextLength?: number; maxOutputTokens?: number
  thinking?: { mandatory: boolean; efforts: Effort[]; supported: boolean }
  inputCU?: number; outputCU?: number; costMultiplier?: number
}
export interface ModelDirectory {
  list(refresh?: boolean): Promise<ModelInfo[]>
  load(scene: ModelScene): Promise<ModelChoice>
  save(scene: ModelScene, choice: ModelChoice): Promise<void>
}
export type ModelReport = Usage & {
  // One local ID per host call, shared by concurrent observers. Page ranges are requested batches.
  callId?: string; first?: number; last?: number
  requestedModel?: string; model?: string; inputTokens?: number; reasoningTokens?: number
  effectiveTokens?: number; thinking?: boolean; effort?: string; applied?: boolean
  requestedThinking?: ThinkingMode
}
export type ModelControls = {
  choice?: ModelChoice
  onReport?(report: ModelReport): void
}
export type GenerateControls = ModelControls & {
  design?: boolean
  signal?: AbortSignal
  resume?: Plan
  onProgress?(first: number, last: number, completed?: Plan): void
  onStage?(message: string): void
}
export type RewriteRequest = {
  instruction: string; context?: string
  targets: { grantId: string; text: string; protectedLiterals: string[] }[]
}
export type Usage = { quotaConsumed?: number; outputTokens?: number; latencyMs?: number }
export type Complete = ((request: {
  messages: { role: 'user' | 'assistant' | 'system'; content: string }[]
  images?: string[]
  maxTokens: number; systemPrompt?: string; temperature?: number; thinking?: boolean | { effort: Effort }
  modelName?: string
}) => Promise<unknown>) & { models?: ModelDirectory }
export interface AiPort {
  models?: ModelDirectory
  turn?: AgentTurn
  generate(request: GenerateRequest, controls?: GenerateControls): Promise<Plan>
  rewrite(request: RewriteRequest, controls?: ModelControls): Promise<{ grantId: string; value: string }[]>
}
export type AgentTurn = (system: string, observation: object, controls: ModelControls & {
  images?: string[]
}) => Promise<unknown>
export type CreateAI = (complete: Complete, onUsage?: (usage: Usage) => void) => AiPort
export type ThemeMode = 'light' | 'dark'
export type ThemeId = ThemeMode | { mode: ThemeMode; accent: string }
export interface LayoutPort {
  layout(plan: Plan, theme: ThemeId): Deck
}

// 06 · UI coordinates user actions. Host integration supplies every dependency.
export type DraftInfo = { id: string; title: string; updatedAt: number }
export type Draft = DraftInfo & { state: EditState; original?: Uint8Array; slideId: string }
export interface DraftPort {
  list(): Promise<DraftInfo[]>
  load(id: string): Promise<Draft>
  save(draft: Draft): Promise<void>
}
export type StudioProps = {
  canvas: CanvasPort; pptx: PptxPort; edits: EditPort; ai: AiPort; layout: LayoutPort
  photos?: PhotoPort
  drafts: DraftPort; example: () => Project
  download(bytes: Uint8Array, filename: string): Promise<void>
}

export type ImageCandidate = Omit<PhotoSource, 'page'> & {
  image: string; thumbnail?: string; width?: number; height?: number
}
export type PhotoPort = {
  search(query: string): Promise<{ items: ImageCandidate[]; cost?: number }>
  download(item: ImageCandidate): Promise<{ file: Blob; cost?: number; license?: string }>
}
