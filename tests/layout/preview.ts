import type { Slide } from '../../src/contracts'
import { layout } from '../../src/layout'
import { samplePlan } from '../shared/sample'
import { densePlan, sparsePlan } from './plans'

const main = document.querySelector('main')!
const aside = document.querySelector('aside')!
const buttons = document.querySelectorAll<HTMLButtonElement>('button')
const resize = new ResizeObserver(entries => {
  for (const { target, contentRect } of entries) {
    target.querySelector('article')!.style.transform = 'scale(' + contentRect.width / 960 + ')'
  }
})

// Test-only approximation for the plain text boxes and fills emitted by layout.
function draw(slide: Slide) {
  const frame = document.createElement('figure')
  const sheet = document.createElement('article')
  frame.append(sheet)
  sheet.style.background = slide.background
  for (const shape of slide.shapes) {
    const element = document.createElement('div')
    element.dataset.id = shape.id
    Object.assign(element.style, {
      left: shape.x + 'px', top: shape.y + 'px', width: shape.w + 'px', height: shape.h + 'px',
      background: shape.fill, borderRadius: shape.kind === 'ellipse' ? '50%' : undefined,
    })
    if (shape.kind === 'text') {
      Object.assign(element.style, {
        fontSize: shape.font.fontSize + 'px', fontFamily: shape.font.fontFamily, color: shape.font.color,
        fontWeight: shape.font.bold ? 'bold' : 'normal', textAlign: shape.align,
        justifyContent: shape.vertical === 'middle' ? 'center' : shape.vertical === 'bottom' ? 'end' : 'start',
      })
      element.textContent = shape.paragraphs.map(para => para.runs.map(r => r.text).join('')).join('\n')
    }
    sheet.append(element)
  }
  main.append(frame)
  resize.observe(frame)
}

function render(key: string) {
  const plan = key === 'dense' ? densePlan() : key === 'sparse' ? sparsePlan() : samplePlan()
  resize.disconnect()
  aside.replaceChildren()
  main.replaceChildren()
  buttons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.plan === key)))
  const decks = (['light', 'dark'] as const).map(theme => {
    const heading = document.createElement('h2')
    heading.textContent = theme === 'light' ? 'Light · 商务简报' : 'Dark · 舞台演示'
    main.append(heading)
    const deck = layout(plan, theme)
    for (const warning of deck.warnings) {
      const row = document.createElement('p')
      row.textContent = theme + ' · ' + warning
      aside.append(row)
    }
    return deck
  })
  for (let i = 0; i < plan.pages.length; i++) decks.forEach(deck => draw(deck.slides[i]))
}
buttons.forEach(button => button.onclick = () => render(button.dataset.plan!))
render('sample')
