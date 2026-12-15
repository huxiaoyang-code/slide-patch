const pptxType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

/** Download a copy in the current browser. Never upload an imported document. */
export async function download(bytes: Uint8Array, filename: string) {
  if (!bytes.byteLength) throw new Error('导出文件为空，请检查文稿。')
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: pptxType }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.hidden = true
  document.body.append(link)
  try {
    link.click()
  } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
}
