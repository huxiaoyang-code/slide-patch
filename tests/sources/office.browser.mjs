// node tests/sources/office.browser.mjs
// In-memory packages, the checked-in synthetic file and a real browser DOMParser. No network.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import JSZip from 'jszip'
import { build } from 'vite'

const result = await build({
  configFile: false,
  logLevel: 'error',
  build: {
    write: false,
    lib: { entry: 'src/sources/office.ts', name: 'Office', formats: ['iife'] },
  },
})
const browser = await chromium.launch({ channel: process.env.SLIDEPATCH_BROWSER || 'chrome', headless: true })
try {
  const page = await browser.newPage()
  await page.route('**/*', route => route.abort())
  await page.addScriptTag({ content: (Array.isArray(result) ? result[0] : result).output[0].code })
  async function read(ext, files) {
    let bytes = files
    if (!Buffer.isBuffer(files)) {
      const zip = new JSZip()
      for (const [name, data] of Object.entries(files)) zip.file(name, data)
      bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    }
    return page.evaluate(async ([name, data]) => {
      const file = new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], name)
      return Office.readOffice(file)
    }, ['private-file.' + ext, bytes.toString('base64')])
  }

  const word = body => ({
    'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body + '</w:body></w:document>',
    'word/comments.xml': '<t>private comments</t>',
  })
  const paragraph = s => '<w:p><w:r><w:t>' + s + '</w:t></w:r></w:p>'
  const docx = {
    ...word('<w:p><w:r><w:t>项目&amp;</w:t></w:r><w:r><w:t>目标</w:t></w:r>' +
      '<w:del><w:r><w:t>private</w:t></w:r></w:del><w:r><w:rPr><w:vanish/></w:rPr><w:t>private</w:t></w:r>' +
      '<w:r><w:rPr><w:rStyle w:val="private"/></w:rPr><w:t>private</w:t></w:r></w:p>' +
      '<w:tbl><w:tr><w:tc>' + paragraph('覆盖率') + '</w:tc><w:tc>' + paragraph('83%') + '</w:tc></w:tr></w:tbl>'),
    'word/styles.xml': '<styles><style styleId="private"><rPr><vanish/></rPr></style></styles>',
  }
  assert.equal(await read('DOCX', docx), '项目&目标\n覆盖率 | 83%')
  await assert.rejects(read('docx', word('<w:p>')), /文件损坏/)
  await assert.rejects(read('docx', { 'word/document.xml': '<!DOCTYPE document><document><body/></document>' }), /文件损坏/)
  await assert.rejects(read('docx', word('<w:p/>')), /没有读到/)
  await assert.rejects(read('docx', word('<w:tbl><w:tr><w:tc/><w:tc/></w:tr></w:tbl>')), /没有读到/)
  await assert.rejects(read('docx', word(paragraph('a'.repeat(8 * 1024 * 1024)))), /内容过多/)
  await assert.rejects(read('docx', Buffer.from('broken')), /文件损坏/)

  const slides = await read('pptx', await readFile('fixtures/external-20.pptx'))
  assert.equal(slides.split('\n---\n').length, 20)
  assert.equal(slides.split('本周已完成系统升级的门店占比达到80%').length, 3)
  const slide = (text, attrs = '') => '<sld ' + attrs + '><cSld><spTree>' +
    '<sp><nvSpPr><cNvPr hidden="1"/></nvSpPr><p><t>private</t></p></sp>' +
    '<sp><p><t>' + text + '</t></p></sp></spTree></cSld></sld>'
  const pptx = {
    'ppt/presentation.xml': '<presentation xmlns:r="urn:rel"><sldIdLst><sldId id="10" r:id="b"/><sldId id="11" r:id="a"/><sldId id="12" r:id="c"/></sldIdLst></presentation>',
    'ppt/_rels/presentation.xml.rels': '<Relationships><Relationship Id="a" Target="slides/slide1.xml"/><Relationship Id="b" Target="/ppt/slides/slide2.xml"/><Relationship Id="c" Target="slides/slide3.xml"/></Relationships>',
    'ppt/slides/slide1.xml': slide('第二页'),
    'ppt/slides/slide2.xml': slide('第一页'),
    'ppt/slides/slide3.xml': slide('private', 'show="0"'),
    'ppt/slides/slide4.xml': slide('private'),
    'ppt/notesSlides/notesSlide1.xml': slide('private'),
  }
  assert.equal(await read('pptx', pptx), '第一页\n---\n第二页')
  await assert.rejects(read('pptx', { ...pptx, 'ppt/slides/slide1.xml': '<sld/>' }), /文件损坏/)

  const sheet = '<worksheet><cols><col min="2" max="2" hidden="true"/></cols><sheetData>' +
    '<row><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>上线日</t></is></c></row>' +
    '<row hidden="1"><c r="A2" t="s"><v>1</v></c></row>' +
    '<row><c r="A3" s="1"><f>private</f><v>0.83</v></c><c r="C3" s="2"><v>45292</v></c></row>' +
    '</sheetData></worksheet>'
  const spreadsheet = {
    'xl/workbook.xml': '<workbook xmlns:r="urn:rel"><sheets><sheet r:id="a" name="试点"/><sheet state="veryHidden" name="private" r:id="b"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="a" Target="/xl/worksheets/sheet1.xml"/><Relationship Id="b" Target="worksheets/sheet2.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><r><t>覆盖</t></r><r><t>率</t></r><rPh><t>private</t></rPh></si><si><t>private</t></si></sst>',
    'xl/styles.xml': '<styleSheet><cellXfs><xf/><xf numFmtId="9"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': sheet,
    'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row><c t="s"><v>1</v></c></row></sheetData></worksheet>',
  }
  assert.equal(await read('xlsx', spreadsheet), '试点\n覆盖率 | 上线日\n83% | 2024-01-01')
  const sparse = sheet.replace('hidden="true"', 'hidden="false"')
  assert.equal(await read('xlsx', { ...spreadsheet, 'xl/worksheets/sheet1.xml': sparse }),
    '试点\n覆盖率 | private | 上线日\n83% |  | 2024-01-01')
  await assert.rejects(read('xlsx', {
    ...spreadsheet, 'xl/worksheets/sheet1.xml': sheet.replace('s="1"', 's="42"'),
  }), /文件损坏/)
  await assert.rejects(read('xlsx', {
    ...spreadsheet, 'xl/worksheets/sheet1.xml': sheet.replace('<v>0.83</v>', ''),
  }), /未计算的公式/)
  await assert.rejects(read('xlsx', {
    ...spreadsheet, 'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="a" TargetMode="External" Target="https://example.invalid/"/></Relationships>',
  }), /文件损坏/)
  console.log('PASS', browser.version(), 'DOCX runs/tables, PPTX page order, XLSX values, hidden data, damaged/oversize packages')
} finally {
  await browser.close()
}
