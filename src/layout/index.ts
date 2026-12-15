import type { Deck, PagePlan, Plan, ThemeId } from '../contracts'
import { list } from './lists'
import { metrics } from './metrics'
import { Page } from './page'
import { palette } from './palette'
import { illustrated } from './photo'
import { closing, cover, heading } from './structure'

export function layout(plan: Plan, theme: ThemeId): Deck {
  const warnings: string[] = []
  const colors = palette(theme)
  const dark = (typeof theme === 'string' ? theme : theme.mode) === 'dark'
  const slides = plan.pages.map((page, index) => {
    // Unsupported numbers are marked by the fact checker. If none can be
    // shown, highlight the original labels rather than large placeholders.
    let data: PagePlan = page
    if (page.kind === 'metrics' && page.items.length && page.items.every(i => i.value === '待补充')) {
      data = { ...page, kind: 'points', items: page.items.map(({ label, detail }) => ({ label, detail })) }
      warnings.push('第 ' + (index + 1) + ' 页缺少可核实的数值，已按要点展示，请复核原始资料。')
    }
    const p = new Page(data, colors, dark, index + 1)
    if (data.photo) illustrated(p, data.photo)
    else switch (data.kind) {
      case 'cover': cover(p); break
      case 'summary': closing(p); break
      case 'metrics': metrics(p, heading(p)); break
      default: list(p, heading(p))
    }
    warnings.push(...p.warnings)
    return p.finish()
  })
  return {
    title: plan.title, width: 960, height: 540, slides, warnings,
    theme: typeof theme === 'string' ? theme : { mode: theme.mode, accent: colors.accent },
  }
}
