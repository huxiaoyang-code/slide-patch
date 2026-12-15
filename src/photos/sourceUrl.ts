// Keep public source pages as attribution. Temporary download credentials
// must stay out of drafts, links shown to the user and PowerPoint notes.
const privateKey = /^x-(?:amz|goog|oss)-|signature|token|credential|accesskeyid|^(?:sig|sign|auth|auth_key|authorization|key|key-pair-id|policy|expires?)$/i

export function photoSourceUrl(input: unknown): string | undefined {
  if (typeof input !== 'string' || input.length > 4096
    || !/^https?:\/\/[^/\\]/i.test(input) || /[\s\\\x00-\x1f]/.test(input)) return
  let url: URL
  try { url = new URL(input) }
  catch { return }
  if (url.username || url.password) return
  for (const key of url.searchParams.keys()) if (privateKey.test(key)) return
  url.hash = ''
  return url.href
}
