import { expect, test } from 'vitest'
import { listSources, readSource, prepareSources, maxSelected, maxListed } from '../../src/sources'

const file = (path: string, data: BlobPart = '资料') => {
  const file = new File([data], path.split('/').at(-1)!)
  Object.defineProperty(file, 'webkitRelativePath', { value: path })
  return file
}

test('preserve different relative paths but exclude sensitive paths, temp files and duplicates', () => {
  const items = ['资料/研发/周报.md', '资料/销售/周报.md', '资料/研发/周报.md',
    '资料/.git/秘密.txt', '资料/node_modules/说明.md', '资料/credentials.txt',
    '资料/.env.txt', '资料/~$计划.docx', '资料/a.jpg', '资料/脚本.exe']
  const { entries, notice } = listSources(items.map(p => file(p)), [])
  expect(entries.map(r => r.path)).toEqual(items.slice(0, 2))
  expect(entries.every(r => r.checked)).toBe(true)
  expect(notice).toContain('同路径')
})

test('empty, over-sized and unsupported files cannot be included', () => {
  const result = listSources([file('empty.txt', ''), file('big.csv', 'x'.repeat(2_097_153)), file('a.js')], [])
  expect(result.entries).toHaveLength(2)
  expect(result.entries.every(r => r.error && !r.checked)).toBe(true)
  expect(result.notice).toContain('1 个不支持')
})

test('large directories need explicit selection and never take an arbitrary subset', () => {
  const files = Array.from({ length: maxListed + 1 }, (_, i) => file(i + '.MD'))
  const full = listSources(files, [])
  expect(full.entries).toHaveLength(maxListed)
  expect(full.entries.some(r => r.checked)).toBe(false)
  const initial = listSources(files.slice(0, maxSelected), [])
  expect(initial.entries.every(r => r.checked)).toBe(true)
  const next = listSources(files.slice(maxSelected, maxSelected + 1), initial.entries)
  expect(next.entries.at(-1)?.checked).toBe(false)
})

test('text files include GBK, UTF-16, TSV blanks and CRLF but reject binary', async () => {
  expect(await readSource(file('a.csv', new Uint8Array([0xd6, 0xd0, 0xce, 0xc4])))).toBe('中文')
  expect(await readSource(file('b.txt', new Uint8Array([255,254,65,0])))).toBe('A')
  expect(await readSource(file('c.tsv', '甲\t\t丙\r\n1\t2\t3'))).toBe('甲 | | 丙\n1 | 2 | 3')
  expect(await readSource(file('数值.csv', '北区,1,100,92,"2,900"'))).toBe('北区,1, 100, 92,"2,900"')
  await expect(readSource(file('d.txt', '\0abc'))).rejects.toThrow('文本')
  await expect(readSource(file('e.md', ' \t \n'))).rejects.toThrow('正文')
})

test('long sources share a bounded request without splitting surrogate pairs', () => {
  const intro = '背景介绍。'
  const long = intro + '历史数据。'.repeat(5000) + '\n跨店退款异常：北区复核。' + '摘要。'.repeat(6500) + '结束。'
  const many = [long, '完整短文', ...Array<string>(18).fill('🚗'.repeat(3020))]
  const extracts = prepareSources(many, '重点说明跨店退款')
  expect(extracts[0]).toContain('跨店退款异常')
  expect(extracts[1]).toEqual(many[1])
  expect(extracts).toHaveLength(20)
  expect(extracts.join('').length).toBeLessThanOrEqual(12000)
  expect(extracts.join('')).not.toMatch(/\p{Cs}/u)
  expect(extracts.every(t => t.trim())).toBe(true)
})

test('avoid slicing a statistic into a smaller number on the excerpt boundary', () => {
  const long = '甲'.repeat(359) + '180%数据。' + '历史资料'.repeat(5000)
  const [value] = prepareSources([long], '说明数据')
  expect(value).toContain('180%数据')
})

test('quote-heavy documents fit the SDK request budget', () => {
  const values = prepareSources(['"'.repeat(12000), '\\'.repeat(16000)], 'A')
  expect(JSON.stringify({ sources: values, material: '"'.repeat(1000), audience: 'A' }).length).toBeLessThan(24000)
  expect(() => prepareSources([''], 'A')).toThrow()
})
