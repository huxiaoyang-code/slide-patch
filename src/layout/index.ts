import type { Deck, Plan, ThemeId } from '../contracts'
import { list } from './lists'
import { metrics } from './metrics'
import { Page } from './page'
import { closing, cover, heading } from './structure'

export function layout(plan: Plan, theme: ThemeId): Deck {
  const warnings: string[] = []
  const slides = plan.pages.map((data, index) => {
    const p = new Page(data, theme, index + 1)
    switch (data.kind) {
      case 'cover': cover(p); break
      case 'summary': closing(p); break
      case 'metrics': metrics(p, heading(p)); break
      default: list(p, heading(p))
    }
    warnings.push(...p.warnings)
    return p.finish()
  })
  return { title: plan.title, width: 960, height: 540, slides, warnings }
}
