# PPTX 模块

`src/pptx/index.ts` 导出 `openPptx(bytes)` 和 `exportPptx(project)`，可直接作为 `PptxPort` 使用。模块只接触浏览器内存中的字节和对象，不发起网络请求。

## 接入

- 导入成功后保留 `project.original`（独立的 Uint8Array）。保存草稿时单独存储原件，并保留每个对象的 `source`。标题、页码、对象名和相同文案都不能代替 ID。
- 工作台按用户操作授权，由编辑模块校验选区和锁。只将已接受的 Deck 与匹配的原件交给导出接口。接口没有授权历史，无法推断两次差异分别来自哪个选区。
- 导入稿的文字编辑尽量保留段落和 run 的数量、顺序、样式，允许清空 run。在同一格式内合并相邻 run 时，只有可唯一映射且原始标记一致的情形才支持写回。混合格式可明确授权选区内按行采用首个选中字符的格式。仅接受可映射的字色、粗体和字号差异。遇到未建模的特殊格式、链接或跨段结构变化时会拒绝导出，建议缩小选区。
- 配合 `editable`、`readonly.reason` 及 `deck.warnings` 显示可编辑范围。字体、颜色和粗体以 run 的显式覆盖值为先。若用户确认全框统一改色，编辑模块需同时处理所有 run 的对应颜色覆盖值。
- 未修改或全部撤销后导出逐字节相同的副本。有修改时从原稿重新建立映射，仅修改相应 XML 片段，非目标 ZIP 部件以解压后的字节为准。导入对象缺少原件时会报错。无原件的新建稿使用 PptxGenJS 写出原生文字、矩形和椭圆。

## 支持边界

| 内容 | 网页端 | 导出 |
| --- | --- | --- |
| 常规标题、文本框 | 段落、文字、字号、字色、粗体、对齐及坐标。继承模板坐标的框不能移动 | 保留未改动的文字、样式和原始 XML |
| 矩形、椭圆 | 位置和可映射的纯色填充 | 保留尺寸、线条等其他属性 |
| 图片 | 内嵌 PNG、JPEG、GIF、WebP 的只读预览。外链不加载，裁剪和效果可能有差异 | 保留原始媒体和关系 |
| 简单表格 | 按行列比例近似预览，最多 256 格。合并格等复杂表格只读 | 保留原生表格 |
| 组合、图表、SmartArt、特殊文字、嵌入对象 | 只读或仅提示类型。动画与切换不播放 | 保留原件部件及原始标记 |
| 母版、版式与主题 | 解析常用占位符继承、字体、主题色及纯色背景。未复现全部母版装饰、字形、列表、渐变和排版效果 | 保留原件部件 |

支持普通 ZIP32、UTF-8 XML 的未加密 .pptx。文件上限 64 MiB，声明解压总量上限 256 MiB，最多 4096 个 ZIP 部件。单个读取的 XML 或关系文件最多 8 MiB，单张预览图最多 20 MiB，预览图总预算 24 MiB。按需读取的部件验证解压长度与 CRC，未读取的嵌入媒体不做完整性扫描。旧格式、宏、签名、受编辑保护的文稿请先在 PowerPoint 中另存为普通副本。

## 本地验证

在仓库根目录运行。常规回归使用合成输入，默认包含仓库中的 20 页合成样稿回归。浏览器检查使用本机无头 Chrome，临时监听 127.0.0.1 的 5181 端口，结束后自动关闭。

```powershell
npm run build
npm test
node tests/pptx/browser.mjs
git diff --check
```

如已取得独立验收样稿，将下方相对目录替换为存有 `fixture.py` 与 `external-20.pptx` 的目录。下列流程会在当前工作树 `tmp/` 下写入导出副本。校验前不要让 PowerPoint 重新保存该副本。

```powershell
$fixtures = Resolve-Path './fixtures-external'
$env:SLIDEPATCH_FIXTURE = Join-Path $fixtures 'external-20.pptx'
npm test
python -B (Join-Path $fixtures 'fixture.py') --check ./tmp/exported.pptx
node tests/pptx/browser.mjs
python -B (Join-Path $fixtures 'fixture.py') --check ./tmp/exported.pptx
```

两次预期结果均为 `EXPORT OK`。另用 PowerPoint 打开 `tmp/exported.pptx` 的第 8 页和 `tmp/generated.pptx` 的第 1 页，核对正文仍是可编辑文字，80% 保持绿色加粗，并检查是否溢出。
