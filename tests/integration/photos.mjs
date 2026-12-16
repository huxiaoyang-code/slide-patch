// Offline only. Both images are synthetic and the host uses the five-page fixture.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect } from '@playwright/test'
import JSZip from 'jszip'
import { runHost } from './host.mjs'

await runHost(false, 'generate', async ({ page, frame, dir, shot, ready, usage }) => {
  const button = name => frame.getByRole('button', { name, exact: typeof name === 'string' })
  const click = name => button(name).click()
  const canvas = frame.getByRole('group', { name: '幻灯片画布' })
  const generate = button('生成 5 页演示文稿')
  const pick = frame.getByLabel('选择本地配图')
  const [jpg, png] = (await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 360
    canvas.height = 240
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#128589'
    ctx.fillRect(0, 0, 360, 240)
    ctx.fillStyle = '#ffc543'
    ctx.fillRect(180, 0, 180, 240)
    const jpeg = canvas.toDataURL('image/jpeg')
    ctx.clearRect(0, 0, 90, 90)
    return [jpeg, canvas.toDataURL('image/png')]
  })).map(url => Buffer.from(url.split(',')[1], 'base64'))
  // APP1 with EXIF Orientation=6 simulates a phone photo rotated 90° clockwise.
  const exif = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex')
  const rotated = Buffer.concat([jpg.subarray(0, 2), exif, jpg.subarray(2)])

  await click(/AI 新建/)
  await frame.getByLabel('主题或材料').fill('给门店试点周报配图，本周升级进度80%。')
  await frame.getByLabel('页数').fill('5')
  const automatic = frame.getByRole('checkbox', { name: '自动配图', exact: true })
  if (await automatic.count()) {
    await expect(automatic).toBeChecked()
    await expect(generate).toBeVisible()
    await automatic.uncheck()
  }
  await expect(button('仅生成 5 页文字稿')).toBeVisible()
  await pick.setInputFiles({ name: '坏图.png', mimeType: 'image/png', buffer: Buffer.from('<svg/>') })
  await expect(frame.getByText(/坏图.png.*无法读取/)).toBeVisible()
  await expect(frame.getByLabel('配图 1 页码')).toHaveCount(0)
  await pick.setInputFiles({ name: 'private-cover.jpg', mimeType: 'image/jpeg', buffer: rotated })
  await expect(frame.getByLabel('配图 1 页码')).toHaveValue('1')

  const folder = await mkdtemp(resolve(dir, 'local-pictures-'))
  await writeFile(join(folder, 'private-chart.png'), png)
  await frame.getByLabel('选择本地文件夹').setInputFiles(folder)
  await expect(button('加入配图')).toBeEnabled()
  const second = frame.getByLabel('配图 2 页码')
  await expect(second).toHaveCount(0)
  await click('加入配图')
  await expect(second).toHaveValue('2')
  await second.fill('1')
  await expect(frame.getByText(/第 1 页选了多张图片/)).toBeVisible()
  await expect(generate).toBeDisabled()
  await second.fill('6')
  await expect(generate).toBeDisabled()
  await second.fill('4')
  await expect(generate).toBeEnabled()
  await shot('photos-picker')
  assert.equal(usage.length, 0)
  await generate.click()

  async function picture(width, height) {
    const image = canvas.locator('img')
    await expect(image).toBeVisible()
    await expect(image).toHaveJSProperty('naturalWidth', width)
    await expect(image).toHaveJSProperty('naturalHeight', height)
    return (await image.getAttribute('src')).split(',')[1]
  }
  const cover = await picture(240, 360)
  assert(!Buffer.from(cover, 'base64').includes('Exif'))
  await shot('photos-cover')
  await click('第 2 页')
  await expect(canvas.locator('img')).toHaveCount(0)
  await click('第 4 页')
  await expect(canvas).toContainText('80%')
  const chart = await picture(360, 240)
  await shot('photos-metric')
  await click('保存草稿')
  await expect(frame.getByText('已保存至最近草稿')).toBeVisible()
  await page.reload()
  await ready()
  await click(/门店系统升级/)
  assert.equal(await picture(360, 240), chart)
  await click('第 1 页')
  assert.equal(await picture(240, 360), cover)

  const download = page.waitForEvent('download')
  await click('导出 PPTX')
  const target = join(dir, 'photos.pptx')
  await (await download).saveAs(target)
  const zip = await JSZip.loadAsync(await readFile(target), { checkCRC32: true })
  const media = zip.file(/^ppt\/media\/[^/]+$/)
  assert.deepEqual((await Promise.all(media.map(f => f.async('base64')))).sort(), [cover, chart].sort())
  assert.equal(zip.file(/^ppt\/slides\/slide\d+\.xml$/).length, 5)
  for (let i = 1; i <= 5; i++) {
    const xml = await zip.file('ppt/slides/slide' + i + '.xml').async('string')
    assert.match(xml, /<a:t>[^<]+<\/a:t>/)
    assert.equal(xml.match(/<p:pic>/g)?.length ?? 0, i === 1 || i === 4 ? 1 : 0)
  }
  for (const file of zip.file(/\.(xml|rels)$/))
    assert.doesNotMatch(await file.async('string'), /private-chart|private-cover|local-pictures-|TargetMode="External"/)
  assert.equal(usage.length, 1)
  console.log('PASS local JPEG orientation, folder opt-in, invalid images, page conflicts, draft reload and embedded images')
})
