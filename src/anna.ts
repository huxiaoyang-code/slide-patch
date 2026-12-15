import type { AnnaAppRuntime } from '@anna-ai/app-runtime'

let connection: Promise<AnnaAppRuntime> | undefined

async function loadBridge() {
  // The host serves its matching SDK, including in the local Anna harness.
  const fallback = '/static/anna-apps/_sdk/latest/index.js'
  const url = new URL(new URLSearchParams(location.search).get('sdk') || fallback, location.href)
  const sdkPath = url.origin === location.origin && url.pathname.startsWith('/static/anna-apps/_sdk/')
    ? url.href : fallback
  const sdk: typeof import('@anna-ai/app-runtime') = await import(/* @vite-ignore */ sdkPath)
  return sdk.AnnaAppRuntime.connect()
}

/** One bridge per iframe. The Anna host manages credentials and renewal. */
export function connectAnna() {
  if (window.parent === window) {
    return Promise.reject(new Error('请从 Anna 应用窗口打开 SlidePatch。'))
  }
  connection ??= loadBridge().catch((err: unknown) => {
    connection = undefined
    throw err
  })
  return connection
}
