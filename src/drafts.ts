import type { Draft, DraftInfo, DraftPort } from './contracts'

const missing = '这份草稿不在当前浏览器中，请重新打开最近草稿。'
const unavailable = '无法访问本机草稿，请允许浏览器保存网站数据，或先导出 PPTX。'

function openDatabase(name: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    let blocked = false
    request.onupgradeneeded = () => {
      request.result.createObjectStore('drafts', { keyPath: 'id' })
      request.result.createObjectStore('recent', { keyPath: 'id' })
    }
    request.onblocked = () => { blocked = true; reject(new Error(unavailable)) }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      if (blocked) request.result.close()
      else resolve(request.result)
    }
  })
}

/** Native structured clones preserve Uint8Array, OOXML locators, locks and undo data. */
export function createDrafts(namespace: string): DraftPort {
  if (!namespace.trim()) throw new Error('缺少草稿存储标识。')

  async function run<T>(stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => IDBRequest<T>) {
    let db: IDBDatabase | undefined
    try {
      db = await openDatabase('slidepatch.drafts:' + namespace)
      const tx = db.transaction(stores, mode)
      return await new Promise<T>((resolve, reject) => {
        tx.onabort = () => reject(tx.error)
        try {
          const request = work(tx)
          // Even successful requests may still be rolled back by a quota error at commit.
          tx.oncomplete = () => resolve(request.result)
        } catch (error) {
          tx.abort()
          reject(error)
        }
      })
    } catch (error) {
      if (error instanceof DOMException && error.name === 'QuotaExceededError') {
        throw new Error('浏览器存储空间不足，草稿未保存。请先导出 PPTX。')
      }
      if (mode === 'readwrite') throw new Error('草稿未保存，请检查浏览器存储权限和剩余空间，或先导出 PPTX。')
      throw new Error(unavailable)
    } finally {
      db?.close()
    }
  }

  return {
    async list() {
      // Do not load every original file just to display the home screen.
      const items = await run<DraftInfo[]>(['recent'], 'readonly', tx => tx.objectStore('recent').getAll())
      return items.sort((a, b) => b.updatedAt - a.updatedAt)
    },
    async load(id) {
      const draft = await run<Draft | undefined>(['drafts'], 'readonly', tx => tx.objectStore('drafts').get(id))
      if (!draft) throw new Error(missing)
      return draft
    },
    async save(draft) {
      const { id, title, updatedAt } = draft
      await run(['drafts', 'recent'], 'readwrite', tx => {
        tx.objectStore('recent').put({ id, title, updatedAt })
        return tx.objectStore('drafts').put(draft)
      })
    },
  }
}

export interface NamespaceStorage {
  get(args: { key: string }): Promise<{ exists: boolean; value?: unknown }>
  set(args: { key: string; value: string }): Promise<unknown>
}

/** Anna scopes this random identifier to the signed-in user and app. No document data leaves IndexedDB. */
export function createHostDrafts(storage: NamespaceStorage): DraftPort {
  const key = 'slidepatch.drafts.namespace'
  const failed = '无法确认当前 Anna 账号的草稿空间，请重试或先导出 PPTX。'
  let ready: DraftPort | undefined
  let pending: Promise<DraftPort | undefined> | undefined

  async function resolve(create: boolean) {
    try {
      let record = await storage.get({ key })
      if (record.exists === false) {
        if (!create) return undefined
        await storage.set({ key, value: crypto.randomUUID() })
        record = await storage.get({ key })
      }
      if (record.exists !== true || typeof record.value !== 'string' ||
          !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(record.value)) throw new Error(failed)
      ready = createDrafts('anna:' + record.value)
      return ready
    } catch {
      throw new Error(failed)
    }
  }

  async function current(create: boolean) {
    if (ready) return ready
    if (pending) {
      const result = await pending
      if (result || !create) return result
    }
    // A read-only lookup may have just returned a miss. Only an explicit save allocates an ID.
    return pending ??= resolve(create).finally(() => { pending = undefined })
  }

  return {
    async list() { return (await current(false))?.list() ?? [] },
    async load(id) {
      const drafts = await current(false)
      if (!drafts) throw new Error(missing)
      return drafts.load(id)
    },
    async save(draft) {
      const drafts = await current(true)
      if (!drafts) throw new Error(failed)
      await drafts.save(draft)
    },
  }
}
