# 网页元素与交互变化抓取工具调研

日期：2026-05-28

## 需求拆解

目标不是普通静态 HTML 抓取，而是需要在真实浏览器环境中：

- 读取选定网页的 DOM、可见文本、可交互元素和资源请求。
- 记录点击、输入、滚动、导航等操作。
- 捕获点击前后 DOM、截图、网络、控制台或状态变化。
- 后续可以复现或分析一次操作流程。

## 已确认存在的相关工具

### Playwright Trace

结论：最适合作为本地自动化方案的基础。

Playwright tracing 可以在每个操作步骤记录 DOM 快照、截图、网络活动和控制台日志，并可用 Trace Viewer 查看操作时间线以及操作前后的页面状态。

来源：https://playwright.dev/mcp/tools/tracing

### Chrome DevTools Recorder

结论：适合人工录制点击流程，再导出 JSON、Puppeteer 或其他自动化脚本；但它偏向“录制和回放用户流程”，不是完整 DOM 差异采集工具。

来源：https://developer.chrome.com/docs/devtools/recorder/reference/

### rrweb

结论：适合记录网页会话和 DOM mutation。它会先记录完整快照，再记录 DOM 节点新增、删除、属性变化、文本变化、鼠标交互、滚动、输入等增量事件。

来源：https://rrweb.com/docs/packages/rrweb/readme
来源：https://rrweb.com/docs/observer

### Browsertrix Crawler

结论：适合高保真网页归档和站点级爬取，能通过浏览器和 Chrome DevTools Protocol 捕获网页资源、截图、文本和 WACZ/WARC 归档；但更偏归档，不是针对任意点击流程做细粒度 DOM 差异分析。

来源：https://crawler.docs.browsertrix.com/

### Crawlee + PlaywrightCrawler

结论：适合构建可扩展爬虫框架，处理 JavaScript 动态页面并递归爬取 URL。它提供爬虫调度和并发能力，但点击后的变化记录需要自行实现。

来源：https://crawlee.dev/js/api/3.15/playwright-crawler

### Crawljax

结论：理念最接近“自动探索点击导致的 DOM 状态变化”。Crawljax 可以探索动态 JavaScript Web 应用，输出 DOM 状态和事件转移形成的 state-flow graph。但项目生态偏 Java/研究工具，现代工程集成成本高于 Playwright。

来源：https://github.com/crawljax/crawljax

## 初步判断

没有一个工具能完全开箱即用地同时满足“选定网页所有元素内容抓取”和“点击过程中所有变化记录”的工程化需求。

更稳妥的本地实现路线是：

1. 使用 Playwright 控制真实浏览器并采集 DOM、可访问性树、截图、网络日志和 trace。
2. 注入 MutationObserver 或 rrweb，记录每次点击后的 DOM 增量变化。
3. 对可交互元素建立清单，按人工指定或规则筛选执行点击，避免盲目点击导致退出登录、提交表单、删除数据等风险。
4. 将每次操作保存为独立 session，包含操作步骤、前后快照、DOM 差异、截图和网络事件。

## 当前工作目录

- 根目录：`E:\web-element-change-crawler`
- 采集结果：`E:\web-element-change-crawler\captures`
- 浏览器轨迹：`E:\web-element-change-crawler\traces`
- 后续脚本：`E:\web-element-change-crawler\scripts`
- 调研文档：`E:\web-element-change-crawler\docs`
