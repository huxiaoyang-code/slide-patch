# SlidePatch

SlidePatch 是一款面向 Anna 的演示文稿编辑器，目标是让用户创建 PPTX，或在别人给出的初稿上选中一句、一个文本框或一组对象，逐项审阅 AI 修改。

**当前版本为开发环境基线。** 启动页验证宿主 SDK 握手。编辑器和 AI 生成流程尚在开发中。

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
| `npm run dev` | 禁用模型，使用内存存储 |
| `npm run dev:mock` | 读取 `fixtures/replies.jsonl` 重放测试响应 |
| `npm run smoke` | 在临时端口启动模拟宿主，用无界面 Chrome 检查 iframe、SDK、草稿往返与模拟响应，结束后关闭 |
| `npm test` | 验证 PPTX 可编辑文字、Unicode 读写与模拟数据格式 |
| `npm run validate` | 使用 Anna 严格校验已构建的应用包 |

## Staging

联调时在 [Anna 开发者控制台](https://staging.anna.partners/developer) 激活开发者权限，然后运行以下命令。设备授权仅限本人刚发起的请求。凭证由 CLI 保存在用户目录。

```sh
npm run anna -- login --host https://staging.anna.partners --no-browser
npm run anna -- apps list --account https://staging.anna.partners
npm run dev:staging
```

真实模式会连接 staging 存储，模型请求会计费。禁止将令牌、个人文稿和本地 `.anna/` 目录提交至仓库。打包使用相对静态资源路径，SDK 从宿主加载。应用不要求额外的本机 Executa 插件。

[Anna 开发文档](https://staging.anna.partners/developers) · [UI SDK](https://staging.anna.partners/developers/apps/app-ui-sdk.md) · [发布说明](https://staging.anna.partners/developers/apps/app-publish.md)
