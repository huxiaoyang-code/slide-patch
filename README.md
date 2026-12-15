# SlidePatch

SlidePatch 是一款面向 Anna 的演示文稿编辑器，目标是让用户创建 PPTX，或在别人给出的初稿上选中一句、一个文本框或一组对象，逐项审阅 AI 修改。

可以从主题或材料生成指定页数的演示文稿，也可导入 PPTX 或打开内置的试点周报示例。选中文字后按 Ctrl+K，核对范围和锁定项，再输入要求。默认仅发送选区，勾选「附带同页上下文」才会附上最多 600 个 UTF-16 代码单元的同页文字。模型无法决定页码、对象或样式。

导出始终另存。导入稿按原始部件定位修改，新建稿输出原生文字、基本图形和嵌入式图片。只读表格的预览由本应用绘制。点击「保存草稿」时将原件、锁和撤销记录保存在当前浏览器的 IndexedDB。线上通过 Anna 存储隔离账号标识，清理网站数据会删除本机草稿。浏览器、域名或本机开发端口改变后，原草稿可能不可见。重要文稿请另存 PPTX。

## 用资料文件夹生成

选择「AI 新建 → 添加文件夹」，也可以点「添加文件」多选。子目录会保留在清单中，方便区分同名文件。取消勾选旧版本，点「预览」核对正文。输入一句话，例如「给区域负责人汇报升级进度，突出风险和下周安排」。听众可以留空。填好页数、确认配色后点击生成。

- 支持 DOCX、XLSX、PPTX、文本型 PDF、TXT、Markdown、CSV、TSV。仅提取可解析文字和表格值。扫描件需先识别文字，旧版二进制 Office 文件需转为新格式。Excel 不执行公式，需在 Excel 中计算后保存。复杂排版、隐藏标记和表格语义可能无法完全还原，请先检查预览。
- 浏览器文件选择器可能提示上传整个文件夹。应用只在本机读取候选资料，生成时将勾选项的预览文字、演示要求、听众和页数交给 Anna。文件名和路径不作为请求字段，原件不会随请求发送。正文可能自带敏感信息，发送前请核对。退出新建页即清空资料选择。已生成的文稿仍可保存为草稿。
- 最多列出 300 项，每次可选 20 份、合计 48 MiB。单个 Office 或 PDF 文件限 12 MiB，纯文本限 2 MiB。PDF 最多 120 页、25 万字。应用会提示读取失败或超限，不将空资料悄悄改用纯主题生成。
- 多份资料合计最多向模型发送 12,000 字，演示要求最多 1,000 字。长文在本机按文件分配篇幅，优先保留开头和与指令相关的片段，界面会标出摘录。每批都会收到相同的资料摘录，数字校验只以发送的资料为依据。模型可能误读数字含义或遗漏信息，请与原件复核。

## 选择配图

新建时可写「杭州漫游指南，帮我搜一下杭州西湖的图片」。点击「搜索并选择图片」核对关键词，再点「搜索」。也可以在左侧直接选择「添加图片」或「搜索图片」。填入每张图对应的页码，然后生成。若只要文字，可跳过配图。

- 本地支持 JPG、PNG 和 WebP，单张上限 12 MiB，最长边不超过 16,384 像素，总像素不超过 5,000 万。添加文件夹会列出最多 300 张候选图片，点击「加入配图」才会处理。单独选图片或用「添加文件」选图时会直接添加。每份最多 12 张，每页 1 张。图片在本机重新编码，最长边 1,600 像素，每张不超过 1 MiB。
- 在线使用 [Anna 图片搜索](https://staging.anna.partners/developers/reference/host-api-web.md)。只提交确认过的关键词和来源限制，预览来自 Google 或 Bing 的缩略图服务。默认限定维基共享资源，点击「直接添加」会向该站请求公开图片及署名信息。切换到「全网搜索」后，部分候选需使用 Anna 的取图服务，另计费并存入应用云空间。若浏览器无法读取返回的临时地址，应用会提示用量，不会自动重试。可从来源页保存有权使用的图片，再从本地添加。
- 文字模型不接收图片、搜图结果、文件名或路径。生成时仍会发送你填写的演示要求。需要对应某个场景时，可在要求中写明该页的内容。排版时按最终页序插图，确认只使用部分页面时会跳过超出页数的图片。
- 图片按原比例插入。画布中的配图只读，整稿换色不改变图片。导出的 PPTX 可以离线查看，文字、图片和基本图形是独立对象。网络图片的出处及可用的许可提示见「文稿详情」和对应页的 PowerPoint 备注。使用前需自行核实来源及许可。

## 主色与背景

输入「做一份杭州秋游指南，整体采用红色系」或「主色 #A61B29，深色背景」时，应用会在本机识别常用配色要求，显示选中的色块。识别只看输入框，不扫描文件正文。颜色词也可能是主题内容，请在生成前确认。可手选色块、使用取色器或直接输入六位 HEX 色值。手动选择优先，点「按描述配色」可恢复自动匹配。

在 SlidePatch 新建的文稿中，点击画布空白处取消选区，点上方「整稿配色」。预览当前页后点击「应用到全部页」，只修改颜色，保留文字和位置。更换配色可以撤销、重做，保存草稿后仍可更换，不会再次调用模型。原版生成的本地草稿也能换色。导入的 PPTX 仍按选区修改字色或填充色。

极亮或极暗的主色会按背景自动调整强调文字和部分标记的明暗。手动设色或锁定样式的对象保留原色，更换背景后请检查这些对象的对比度。

## 自定义页数

页数可直接输入正整数。1 页只写正文，2 页安排封面和总结，更多页数包含首尾两页。总页数没有另设产品上限，超长文稿会受到浏览器内存、草稿存储空间和导入安全限制。

- 每批最多请求 10 页。例如 13 页分为 7 页和 6 页。后续批次会附上最多 24 个已生成的页面标题帮助衔接。每批单独消耗 Anna 额度，连续调用 5 次后等待确认。停止等待会阻止后续批次，已发请求可能计费。
- 少页时先尝试把独立的要点或数字分开放到不同页。仍然不足时可只补缺页，或使用已有内容。多页时可勾选需要的页面，也可全部保留。有效批次只暂存在当前页面，刷新前请进入编辑器保存草稿。
- 模型输出被截断、格式损坏或请求失败时，不会自动重试。后续批次出错可从之前完成的批次继续。

## 开发

准备 Node.js 24、npm、[uv](https://docs.astral.sh/uv/) 和 Chrome。CLI 与 SDK 在项目中固定版本。首次运行需要联网下载 npm 包和 Anna 的 Python 桥接运行时。

```sh
npm ci --ignore-scripts
npm run doctor
npm run build
npm run validate
npm test
npm run smoke
npm run dev
```

打开 CLI 输出的 Dashboard 地址，默认为 `http://localhost:5180/`。应用在 Anna iframe 中运行。修改源码时，在另一个终端运行 `npm run watch` 更新 `bundle/`。独立打开 `index.html` 无法完成 SDK 握手。

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 禁用模型，试用示例、手改、保存及导出可用 |
| `npm run dev:mock` | 只用于重放 SDK 握手测试响应，业务回归请运行下方集成测试 |
| `npm run smoke` | 在临时端口启动模拟宿主，用无界面 Chrome 检查 iframe、SDK、草稿往返与模拟响应，结束后关闭 |
| `npm test` | 运行各模块与跨模块回归 |
| `npm run validate` | 使用 Anna 严格校验已构建的应用包 |

## 离线端到端联调

```sh
npm run test:integration
npm run test:sources
python -B fixtures/fixture.py --check tmp/integration/offline/edited.pptx
node tests/integration/drafts.browser.mjs
```

第一条命令构建真实应用，通过 Anna CLI 在临时端口启动浏览器宿主。模拟模型回复，执行 [20 页样稿](fixtures/external-20.pptx) 导入、表格预览、锁住 80%、真实拖选、拒绝越界、确认改写、撤销重做、刷新恢复、下载、混合格式审阅、生成 5 页和整稿换色，用合成目录验证选取、预览、生成和导出，再检查少页、多页和本地拆页。配色用例还会读取导出文件的颜色、检查撤销重做和重开草稿。仅离线模式为静态回复固定一次授权 ID，真实请求使用随机 ID。第二条命令覆盖 Office、PDF、取消读取和工作台请求内容。第三条命令独立比较 76 个 ZIP 部件及目标页 XML，仅需 Python 标准库。最后一条覆盖草稿保存异常回滚和隔离。

[模块接口](src/contracts/README.md) · [导入与保真限制](src/pptx/README.md) · [选区保护](src/edits/README.md)

## Staging

构建后运行 `node tests/integration/sources.mjs staging`，用临时生成的虚构文件夹验证资料生成。它会调用一次真实模型，使用当前登录账号的额度。结果在 `tmp/integration/staging/sources.pptx`，用量见同目录的 `sources-usage.json`。

运行 `node tests/integration/colors.mjs staging` 会调用一次真实模型，使用短篇杭州秋游要求核对红色系演示和原生 PPTX 颜色。省略 `staging` 可离线测试。

配图的离线联调包含在 `npm run test:integration` 中。使用合成图片验证手机方向、透明 PNG、文件夹选图、页码冲突、草稿恢复和 PPTX 内嵌。构建后单独执行 `node tests/integration/search.mjs staging` 会消耗一次真实搜图的额度，使用公开关键词「杭州西湖」，检查预览和直接添加，不生成文稿。搜索结果可能变化。

自定义页数实测使用 16 份虚构月报，共 11,540 字。运行 `node tests/integration/page-count.mjs` 只检查样本。附加 `staging 10` 或 `staging 13` 参数才调用真实模型，分别预计消耗一次或两次请求的额度。

联调时在 [Anna 开发者控制台](https://staging.anna.partners/developer) 激活开发者权限，然后运行以下命令。设备授权仅限本人刚发起的请求。凭证由 CLI 保存在用户目录。

```sh
npm run anna -- login --host https://staging.anna.partners --no-browser
npm run anna -- apps list --account https://staging.anna.partners
npm run dev:staging
```

开发宿主可桥接 staging。`dev:staging` 会连到真实模型和 Web 服务，模型、搜索和 Anna 取图均会计费。要复现真实流程，完成构建后分别执行 `node tests/integration/app.mjs staging-rewrite` 与 `node tests/integration/app.mjs staging-generate`，每项发起一次模型请求。生成内容与响应时间会变化。禁止将令牌、个人文稿和本地 `.anna/` 目录提交至仓库。打包使用相对静态资源路径，SDK 从宿主加载。应用不要求额外的本机 Executa 插件。

[Anna 开发文档](https://staging.anna.partners/developers) · [UI SDK](https://staging.anna.partners/developers/apps/app-ui-sdk.md) · [发布说明](https://staging.anna.partners/developers/apps/app-publish.md)
