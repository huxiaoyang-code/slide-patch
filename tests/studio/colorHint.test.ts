import { expect, test } from 'vitest'
import { colorHint, presetColors } from '../../src/studio/colorHint'

test('recognizes each preset by its displayed name', () => {
  for (const { name, hex } of presetColors) {
    expect(hex).toMatch(/^#[0-9A-F]{6}$/)
    expect(colorHint(name)).toEqual({ accent: hex })
  }
})

test.each([
  '红色系', '红色调', '做一个红色的杭州秋游PPT', '用红色', '以红色为主', '红色主题', '中国红风格', '红色为主色调',
  'Use red', 'A red-themed presentation', 'primary color: red',
])('reads the requested accent in %s', text => {
  expect(colorHint(text)).toEqual({ accent: '#C62828' })
})

test('keeps the full shade name and treats 蓝底 as an accent only', () => {
  expect(colorHint('杭州秋游，配色用酒红色')).toEqual({ accent: '#8B243B' })
  expect(colorHint('酒红色系')).toEqual({ accent: '#8B243B' })
  expect(colorHint('主色调为深红')).toEqual({ accent: '#991B1B' })
  expect(colorHint('用深红色')).toEqual({ accent: '#991B1B' })
  expect(colorHint('蓝底白字')).toEqual({ accent: '#245CB5' })
})

test('reads six-digit colors and background modes independently throughout the brief', () => {
  expect(colorHint('主色#A61B29')).toEqual({ accent: '#A61B29' })
  expect(colorHint('主题色用#A50E16，浅底')).toEqual({ accent: '#A50E16', mode: 'light' })
  expect(colorHint('深色背景')).toEqual({ mode: 'dark' })
  expect(colorHint('浅色主题，主色调为橙色')).toEqual({ mode: 'light', accent: '#C45113' })
  expect(colorHint('材料'.repeat(5000) + '。Accent: #a61b29, light background'))
    .toEqual({ accent: '#A61B29', mode: 'light' })
  expect(colorHint('Dark mode with a purple palette')).toEqual({ mode: 'dark', accent: '#7042AA' })
  expect(colorHint('Use red with a dark background')).toEqual({ mode: 'dark', accent: '#C62828' })
})

test.each([
  '', '做一个红色旅游的PPT', '以红色文化为主题', '杭州秋游看红枫', '蓝牙耳机', '暴雨红色预警',
  '用绿色能源发电', 'Red Cross and green energy', 'Credit card', '订单 #123456', '主色 #abc', '主色 #12345678',
])('ignores subject matter and malformed values in %s', text => {
  expect(colorHint(text)).toEqual({})
})

test('does not apply a negated color or mode', () => {
  expect(colorHint('不要红色，用蓝色')).toEqual({ accent: '#245CB5' })
  expect(colorHint('不要红色系改用绿色系，浅色背景')).toEqual({ accent: '#006549', mode: 'light' })
  expect(colorHint('不用红色系，也不要深色背景')).toEqual({})
  expect(colorHint('不使用浅色背景，深底')).toEqual({ mode: 'dark' })
  expect(colorHint('Use blue, not a red theme')).toEqual({ accent: '#245CB5' })
})
