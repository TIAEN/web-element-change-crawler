# 人工点击网页元素追踪器使用说明

## 目标

这个工具不是自动点击程序。它只在你人工操作网页时记录：

- 每一页的完整元素清单。
- 每次点击的目标元素。
- 点击和页面脚本造成的 DOM 变化。
- 页面跳转、SPA 路由变化。
- 页面和点击时的可见区域截图。

## 启动本地服务

可以直接双击桌面快捷方式：

```text
C:\Users\FLY\Desktop\网页元素追踪器.lnk
```

快捷方式会启动本地服务，并打开控制面板。

也可以在 PowerShell 中运行：

```powershell
powershell -ExecutionPolicy Bypass -File "E:\web-element-change-crawler\scripts\start-recorder.ps1"
```

启动后会打开本地面板：

```text
http://127.0.0.1:58732/
```

面板会显示中文事件计数，并在“实时抓取内容”区域滚动输出最近抓取到的页面快照、人工点击、元素变化、页面跳转和截图摘要。完整数据仍以 JSONL、JSON 和 PNG 文件保存到 `captures` 目录。

## 安装 Chrome 扩展

1. 在当前 Chrome 打开 `chrome://extensions/`。
2. 开启“开发者模式”。
3. 点击“加载已解压的扩展程序”。
4. 选择目录：`E:\web-element-change-crawler\extension`。
5. 工具栏会出现“网页元素追踪器”扩展。

这个方案用于追踪当前 Chrome，不需要用 Playwright 接管浏览器，也不需要开启远程调试端口。

## 记录流程

1. 先确认本地面板已打开。
2. 点击 Chrome 工具栏里的“网页元素追踪器”扩展。
3. 点击“启动”。
4. 回到你要追踪的网页，正常点击、输入、跳转。
5. 结束后再次打开扩展，点击“停止”。

也可以在 `http://127.0.0.1:58732/` 上启动或停止本地 session；但为了确保已打开页面都注入追踪脚本，优先使用扩展弹窗里的“启动”。

## 输出位置

每次记录会创建一个独立目录：

```text
E:\web-element-change-crawler\captures\YYYY-MM-DD_HH-mm-ss_manual
```

主要文件：

```text
events.jsonl       全量事件流水
pages.jsonl        每页元素快照索引
clicks.jsonl       人工点击事件
mutations.jsonl    DOM 增量变化
navigation.jsonl   页面跳转和路由变化
screenshots.jsonl  截图索引
snapshots\*.json   每页完整元素清单
screenshots\*.png  可见区域截图
session.json       本次记录元信息
```

## 隐私与限制

- 密码、token、cookie、authorization、secret 等字段会默认屏蔽。
- 普通输入框的值默认记录为 `[masked-input]`，避免把账号、姓名、手机号等内容写入文件。
- 截图会保存可见页面内容，可能包含敏感信息；但文件只写入本机 E 盘。
- Chrome 不允许扩展注入 `chrome://`、Chrome Web Store 等受保护页面。
- closed shadow DOM 无法读取；open shadow DOM 会尽量展开记录。
- 跨域 iframe 只有在 Chrome 允许扩展注入对应 frame 时才会单独记录。

## 关闭本地服务

```powershell
powershell -ExecutionPolicy Bypass -File "E:\web-element-change-crawler\scripts\stop-recorder.ps1"
```
