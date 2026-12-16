import type { Deck, GenerateRequest, Plan, Shape, Slide } from '../contracts'
import { figures } from '../ai/numbers'
import { palette } from '../layout/palette'
import { runTools, textCollisions, type Run } from './loop'
import { composition, describe, makeShape, objectSpec } from './scene'
import { visibility } from './visibility'

const design = [
  '从空白页面开始自由设计单页。目标是让人一眼看懂最重要的结论或看清证据。根据内容独立决定视觉概念、阅读顺序、网格、对比、留白、图片比例、字体与图层，绝不套固定模板。',
  '像专业杂志的美术编辑一样，先选一个视觉母题和一个决定性的主次比例。考虑海报、跨页摄影、局部特写、数据聚焦、空间注释、流程图、时间路径、分层对照。匹配内容关系，不要把所有内容排成同等大小的条目。保持全稿字体和强调色统一，但变换构图。',
  '主动避开标题居左上加下划线、分隔线串联条目、等宽卡片、无意义圆点这些惯用版式。拒绝把图文硬塞在标题栏下面。主体可以占据画面全高，标题也可置于侧边、空白区域或与一组注解共享一列。使用有意义的大字与细节尺度对比。',
  '古籍、人文类可让宋体 SimSun 与现代黑体 Microsoft YaHei 分别承担标题与解说，借鉴博物馆展签或出版物，依据材料的时代气质选色。不要机械照搬；其他主题自行选择风格。页面四周一般留 24–48pt，出血背景除外。考虑放映距离，避免小字、过长行及行尾孤字。',
  '有素材先观察图中细节，把图用作证据。可用同一原图做全景与局部特写；不要遮挡关键区域。无法可靠定位时只做版式和文字引导，禁止猜测标记。',
  '调用 {"tool":"compose","objects":[...]} 从底到顶创建页面。对象数组的顺序就是叠放次序。需要特殊背景可铺满底层矩形。注意画布宽度 width 和高度 height 均为 pt，旋转后的所有对象也必须在画面内，禁止负坐标。禁止用 emoji 作为插画。',
  '配色优先遵守用户在 instruction 指定的具体色系与风格。若有 selectedAccent 则保留此主色搭配用户要求的辅色。colors 是本机默认参考色板，和用户指定的颜色冲突时放弃默认色。延续前页的字体和用色，核对实际色值。不要把与主题无关的装饰带到每页。',
  '用构图表达内容关系。百分比可以用精确等比的进度条辅助，流程用引导线、路径或方向图形，行动按先后或依赖关系安排。避免凭空加页码和数字。若需要步骤编号，只能用 ordinals 中的整套编号作为独立文字对象，按顺序一项一个。若 ordinals 为空，改用无编号的图形或路径。',
  objectSpec,
  'ellipse 是实心椭圆，无法表示可变圆弧。用矩形按数值比例表达进度，不要叠两个实心圆冒充进度环。chevron 和 rightArrow 有凹口，适合作为连接符，文字需放在箭头外的平整区域。确保文字和背景对比足够，小字不要压在图形边缘。',
  'content 是本页要表达的文字。文字对象优先用 ref 绑定对应 id 代替 text，不要同时给两者。标题单独保留，每条 content 都要在画面中出现一次；可把多条原文合到一个 text，或用换行拆分。可增加简短图注，禁止编造新事实或数字。',
  '有 photoAspect 时必须放入 kind:"photo"，默认等比完整居中适配。可加 crop:{x,y,w,h}，单位为原图比例0到1。最多使用三次。没有 photoAspect 时请用图形和文字构图，禁止使用 photo、伪造图片或留占位符。勿写网址或图片数据。',
].join('\n')
const compact = (t: string) => t.replace(/\s/g, '')
export function composePage(input: unknown, slide: Slide, deck: Deck, ordinals: string[] = []) {
  const { objects } = composition.parse(input)
  const colors = palette(deck.theme ?? 'light')
  const photo = slide.shapes.find((s): s is Extract<Shape,{kind:'readonly'}> =>
    s.kind === 'readonly' && s.previewKind === 'generated-photo')
  const photos = objects.filter(o => o.kind === 'photo')
  if (photo && !photos.length || photos.length > 3) throw Error('请保留指定图片，最多三处。')
  const shapes = objects.map((obj, i) => {
    const shape = makeShape(obj, slide.id + '-design-' + (i + 1), { slide, colors, photo })
    const title = slide.shapes.find(s => s.id === slide.id + '-title')
    if (obj.kind === 'text' && (obj.ref === slide.id + '-title' || title?.kind === 'text' &&
        compact(obj.text ?? '') === compact(title.paragraphs.map(p => p.runs.map(r => r.text).join('')).join(''))))
      shape.name = '标题'
    return shape
  })
  const strings = (items: Shape[]) => items.flatMap(s =>
    s.kind === 'text' ? [s.paragraphs.map(p => p.runs.map(r => r.text).join('')).join('\n')] : [])
  const source = strings(slide.shapes)
  if (!shapes.some(s => s.kind === 'text' && s.name === '标题')) throw Error('必须用独立文字框保留标题，建议 ref 绑定标题 id。')
  const result = strings(shapes)
  const text = compact(result.join(''))
  for (const line of source) if (!text.includes(compact(line))) {
    throw Error('遗漏或改变内容，请用 ref 放回原文：' + line.slice(0, 100))
  }
  const allowed = new Set(source.flatMap(figures))
  const extras = result.filter(line => figures(line).some(n => !allowed.has(n)))
  // Only an entire set of standalone step labels can be inferred from item count.
  // A measurement, date, percentage or number embedded in new copy must be sourced.
  if (extras.length && (extras.length !== ordinals.length ||
    extras.some((line, i) => line !== ordinals[i] && line !== ordinals[i].padStart(2, '0')))) {
    const added = extras.flatMap(figures).find(n => !allowed.has(n))
    throw Error('没有来源的数字 ' + added + '。删掉所有额外的数字、序号、页码。保留原文，改用不带编号的图形或连线。')
  }
  return { ...slide, shapes }
}

export async function designDeck(run: Run, deck: Deck, plan: Plan, request: GenerateRequest) {
  const { width, height } = deck
  const slides: Slide[] = []
  const warnings = [...deck.warnings]
  for (const [i, slide] of deck.slides.entries()) {
    run.signal.throwIfAborted()
    const photo = slide.shapes.find(s => s.kind === 'readonly' && s.previewKind === 'generated-photo')
    const content = slide.shapes.flatMap(s => s.kind === 'text' ?
      [{ id: s.id, role: s.name, text: s.paragraphs.map(p => p.runs.map(r => r.text).join('')).join('\n') }] : [])
    const page = i + 1
    const count = plan.pages[i]?.items.length ?? 0
    const ordinals = count < 2 || /(?:不|勿|禁止|无需).{0,10}(?:数字|序号|编号)/.test(request.material)
      ? [] : Array.from({ length: count }, (_, n) => String(n + 1))
    const progress = (msg: string) => run.progress('第 ' + page + ' / ' + deck.slides.length + ' 页 · ' + msg)
    let checked: Slide | undefined
    try {
      const designed = await runTools({ ...run, progress, onReport: r => run.onReport?.({ ...r, first: page, last: page }) }, {
        system: design,
        input: { instruction: request.material, audience: request.audience, title: deck.title, width, height,
          page, total: deck.slides.length, colors: palette(deck.theme ?? 'light'), content, ordinals,
          selectedAccent: typeof deck.theme === 'object' ? deck.theme.accent : undefined,
          agenda: plan.pages.slice(Math.max(0, i - 5), i + 6).map(s => s.title),
          lastLayout: slides.at(-1)?.shapes.slice(0, 20).map(s => ({ ...describe(s), text: undefined })),
          photoAspect: photo ? +(photo.w / photo.h).toFixed(4) : undefined },
        assets: photo?.kind === 'readonly' && photo.previewDataUrl ? [photo.previewDataUrl] : [],
        apply(answer) {
          const result = composePage(answer, slide, deck, ordinals)
          const { issues, adjustments } = visibility(result, true)
          if (issues.length) throw new Error(issues.join(' / '))
          return { result, adjustments, frame: { width, height, slide: result } }
        },
        check(frame, _, after) {
          const problems = [...after.issues.filter(i => /越界|溢出/.test(i)), ...textCollisions(frame.slide)]
          if (!problems.length) checked = frame.slide
          return problems
        },
      })
      slides.push(designed)
    } catch (e) {
      run.signal.throwIfAborted()
      const reason = e instanceof Error ? e.message : '无法生成设计。'
      const interrupted = /Anna|额度|请求失败|不可用|超时|过滤/.test(reason)
      const recover = interrupted && checked
      const detail = reason.startsWith('达到设计轮数上限') ? '多次调整后仍未通过排版检查。' : reason
      warnings.push('第 ' + page + (recover ? ' 页复核中断，保留已通过排版检查的设计。' : ' 页设计未完成，保留基础排版。') + detail)
      slides.push(recover || slide)
      // Stop after a transport failure or quota error.
      if (interrupted) {
        if (page < deck.slides.length) warnings.push('已停止后续设计，其余页保留基础排版。')
        slides.push(...deck.slides.slice(page))
        break
      }
    }
  }
  return { ...deck, slides, warnings }
}
