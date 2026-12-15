# SlidePatch 版式对照

在应用工作树根目录使用项目的 Node 环境。运行以下检查前请确保本地 5185 端口空闲。

```powershell
npm run build
npm test
node tests/layout/check.mjs
git diff --check
```

浏览器检查脚本默认使用本机 Chrome。可用 `SLIDEPATCH_BROWSER` 指定本地已有的 Playwright 浏览器通道。脚本启动 127.0.0.1 上的 Vite，禁止页面请求其他来源，用无头浏览器逐个切换三份固定大纲，检查两套主题的页数、可见文字边界、行高和告警。对照截图仅保存在 `tmp/layout/`，脚本结束后关闭浏览器和服务。

要交互查看，单独运行 `npm exec --offline -- vite --host 127.0.0.1 --port 5185 --strictPort`，访问 [版式对照](http://127.0.0.1:5185/tests/layout/preview.html)。三个按钮分别显示 6 页共享样稿、10 页密集稿和 5 页少量材料稿。少量材料稿第 3 页应保留定性说明，两套主题各有一条缺少数值的提醒。

## 集成复核

- `layout(plan, theme)` 为同步纯函数。按共享契约传入已校验的大纲。页和内容对象按顺序与字段分配 ID，相同大纲切换主题可对照文字。重排页面或条目后不能据此推断原对象身份。切换主题以传入的 Plan 为准，不会读取后续的编辑历史。
- 文字使用本地 Microsoft YaHei。模块估算换行并保留完整原文，标题最低 24 pt，其余文字最低 16 pt。遇到容纳不下的字段，请向用户显示 `deck.warnings`。预览按 1.34 倍行高模拟文字。真实画布与 PowerPoint 仍需复核字体替换、中英混排、显式换行及长数字。
- 单指标页只保留可编辑的数值与说明，避免数字改变后仍展示旧进度条。导出时检查原生文字和形状能否分别选中。
