import type { Slide } from '../contracts'

// Keep this narrower than the new-deck photo planner. The word “配图” alone
// often refers to a picture that can already be moved or resized.
function photoRequest(instruction: string) {
  const text = instruction.replace(/“[^”]*”|「[^」]*」|‘[^’]*’|"[^"]*"/g, '…')
  for (const part of text.split(/[，。；！？,;!?\n]/)) {
    const clause = part.trim()
    if (!clause || /改(?:写)?[成为]|替换|写成|文案|文字改|标题改|删掉|删除|改写|翻译|引号|句子|换成/.test(clause)) continue
    if (/(?:为什么|为何|怎么).{0,12}(?:没有|没|缺少|未).{0,8}(?:配图|图片|照片|插图|图像|图)[了呢啊吗呀]*$/.test(clause)) return 'why'
    if (/不|无需|无须|别|勿|禁止|取消|避免|原图|这张图|(?:已有|现有|原有|选中)的?(?:图片|照片|配图)|\b(?:no|not|without|don't|never|existing)\b/i.test(clause)) continue
    if (/放大|缩小|缩放|对齐|裁剪|旋转|移动|调大|调小|图表|图形|图标|图例|形状|边框|箭头|流程图|示意图|柱状图|折线图|饼图|关系图|结构图|图注/.test(clause)) continue
    if (/(?:新增|增加|添加|生成|补(?:充|上)?|插入|加(?!大|宽|高|粗|深)|搜(?:索)?|找|下载|上传|配(?=上|一|几|张|些)|放(?=上|一|几|张|些|图|照片)).{0,24}(?:图片|照片|插图|配图|图像|图)(?:放?[到在](?:这[页里]|[左右][侧边]))?[吧呢吗呀]*$/.test(clause) ||
      /^(?:请|帮我|麻烦|自动|在?这里|本页|这页|需要|想要|一张)*(?:给.{1,16}|为.{1,16})?配图[吧吗]*$/.test(clause) ||
      /\b(?:add|insert|find|search for|include) (?:an? |some )?(?:photos?|images?|pictures?)\b/i.test(clause)) return 'add'
  }
}

export function photoEditHint(instruction: string, slide: Slide, page: number, warnings: string[]) {
  const request = photoRequest(instruction)
  if (!request) return
  let reason = ''
  if (request === 'why') {
    const picture = slide.shapes.some(s => s.kind === 'readonly' && s.previewKind !== 'generated-table' &&
      (s.previewKind === 'imported-photo' || s.previewKind === 'generated-photo' || s.previewDataUrl))
    const record = warnings.find(w => w.startsWith('第 ' + page + ' 页') && /配图失败|未完成配图|缺少明确的公开配图关键词/.test(w))
    reason = picture ? '本页已有图片。' : record?.replace('，请手动选图', '') ?? '本页未识别到图片，没有记录具体原因。'
  }
  return reason + '编辑时暂不能搜图或添加新图片。可在「AI 新建」时配图，或导出后用 PowerPoint 添加。本次未调用 AI。'
}
