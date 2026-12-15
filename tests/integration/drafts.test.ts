import { expect, test, vi } from 'vitest'
import { createDrafts, createHostDrafts } from '../../src/drafts'
import { newDraft } from '../../src/studio/review'
import { sampleState } from '../shared/sample'

const draft = () => newDraft({ deck: sampleState().deck })

test('a missing account key is distinct from a read failure, with no anonymous fallback', async () => {
  const get = vi.fn(async () => ({ exists: false }))
    .mockRejectedValueOnce(new Error('offline'))
  const set = vi.fn()
  const drafts = createHostDrafts({ get, set })
  expect(get).not.toHaveBeenCalled()
  await expect(drafts.list()).rejects.toThrow('Anna')
  await expect(drafts.list()).resolves.toEqual([])
  await expect(drafts.load('missing')).rejects.toThrow('不在当前浏览器')
  expect(set).not.toHaveBeenCalled()
})

test('never overwrite a malformed account key or claim a save before its readback', async () => {
  const set = vi.fn()
  const malformed = createHostDrafts({ get: async () => ({ exists: true, value: null }), set })
  await expect(malformed.save(draft())).rejects.toThrow('Anna')
  expect(set).not.toHaveBeenCalled()

  const missing = createHostDrafts({ get: async () => ({ exists: false }), set })
  await expect(missing.save(draft())).rejects.toThrow('Anna')
  expect(set).toHaveBeenCalledExactlyOnceWith({ key: 'slidepatch.drafts.namespace', value: expect.any(String) })
})

test('unavailable IndexedDB does not masquerade as an empty list or a successful save', async () => {
  const drafts = createDrafts('unavailable')
  await expect(drafts.list()).rejects.toThrow('无法访问本机草稿')
  await expect(drafts.save(draft())).rejects.toThrow('未保存')
})
