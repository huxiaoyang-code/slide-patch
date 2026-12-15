import { expect, test } from 'vitest'
import { layout } from '../../src/layout'
import { firstAvailable, illustratedDeck, imageRequest, placementIssue, type Placement } from '../../src/photos/planner'
import { samplePlan } from '../shared/sample'
import { jpeg, png } from './fixtures'

test.each([
  ['帮我搜一下杭州西湖的图片', '杭州西湖'],
  ['搜索杭州西湖图片', '杭州西湖'],
  ['搜索杭州西湖相关的照片', '杭州西湖'],
  ['给西湖秋游自动配图。找一张雷峰塔夜景图', '雷峰塔夜景'],
  ['先不用配图，最后请查找几张西湖断桥的照片', '西湖断桥'],
  ['做一份杭州导览\n搜索 West Lake 图片', 'West Lake'],
])('suggests only the explicit subject in %s', (brief, keyword) => {
  expect(imageRequest(brief)).toBe(keyword)
})

test.each([
  '西湖秋游，配上图片', '自动配图', '每一页都要有照片', '每页都有插图',
  '特别需要照片', '请添加一张图', '给每页配一些图片', '放几张照片',
  '帮我搜索图片', '搜索几张相关的图片', '请搜一下合适的照片', '搜图', 'search for images',
  '材料'.repeat(36) + '。请配图。补充说明见附件。', '搜索公司内部资料。给演示配图',
  '请搜索' + '很长的一段文字'.repeat(4) + '图片',
])('requests a picker with an empty query for %s', brief => {
  expect(imageRequest(brief)).toBe('')
})

test.each([
  '不用搜图', '不需要配图', '不要搜索西湖图片', '别自动配图', '请勿配图', '无需插入照片',
  '不自动配图', '禁止配图', '不希望添加图片',
  '纯文字，不要有照片', '不想要图片', 'do not search for images', '西湖秋游指南',
  '财报数据需搭配图表', '找一张折线图', '门店试点进度为 80%',
])('does not request photos for %s', brief => {
  expect(imageRequest(brief)).toBeUndefined()
})

const local = (page: string): Placement => ({
  id: 'local-' + page, label: 'private-file.jpg', photo: { dataUrl: jpeg, width: 3, height: 2 }, page,
})
const source = { url: 'https://example.org/lake', title: '湖景', license: 'CC0' }
const online = (page: string): Placement => ({
  id: 'online-' + page, label: source.title, photo: { dataUrl: png, width: 1, height: 1 }, page, source,
})

test('fills the first open page and checks page numbers as positive decimal integers', () => {
  expect(firstAvailable([])).toBe('1')
  const items = [local('3'), online('01')]
  expect(firstAvailable(items)).toBe('2')
  expect(placementIssue(items, 3)).toBe('')
  expect(placementIssue([...items, local('1')], 3)).toContain('第 1 页选了多张')
  for (const page of ['', '0', '-1', '1.5', '1e0', ' 1', '4', '9007199254740993'])
    expect(placementIssue([local(page)], 3)).toContain('第 1 至 3 页')
})

test('places pictures after generation without changing the resumable plan or leaking local names', () => {
  const plan = samplePlan()
  const original = layout(plan, 'dark')
  expect(illustratedDeck({ layout }, plan, 'dark', [])).toEqual(original)
  const deck = illustratedDeck({ layout }, plan, 'dark', [online('4'), local('1')])
  expect(plan).toEqual(samplePlan())
  expect(deck.photoSources).toEqual([{ ...source, page: 4 }])
  expect(JSON.stringify(deck)).not.toContain('private-file')
  expect(deck.slides[0].shapes).toContainEqual(expect.objectContaining({ previewDataUrl: jpeg }))
  expect(deck.slides[3].shapes).toContainEqual(expect.objectContaining({ previewDataUrl: png }))
  for (const i of [1, 2, 4, 5]) expect(deck.slides[i]).toEqual(original.slides[i])
})

test('partial generation warns about skipped photos and records only included credits', () => {
  const plan = samplePlan()
  plan.pages = plan.pages.slice(0, 2)
  const deck = illustratedDeck({ layout }, plan, 'light', [local('2'), online('4'), local('6')])
  expect(deck.slides).toHaveLength(2)
  expect(deck.slides[1].shapes).toContainEqual(expect.objectContaining({ previewDataUrl: jpeg }))
  expect(deck.photoSources).toBeUndefined()
  expect(deck.warnings.join(' ')).toContain('第 4、6 页')
})
