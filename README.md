# 网页元素追踪器

网页元素追踪器是一个用于人工浏览过程记录的本地工具。它不会自动点击网页，而是在你手动操作当前 Chrome 页面时，记录每一页的元素快照、点击目标、DOM 变化、页面跳转和截图。

## 功能

- 追踪当前 Chrome 中已打开的网页。
- 记录每一页的完整元素清单。
- 记录人工点击的目标元素、坐标和选择器。
- 记录点击或页面脚本引起的 DOM 增量变化。
- 记录页面跳转和 SPA 路由变化。
- 保存可见区域截图。
- 在本地控制面板滚动显示最近抓取内容。
- 使用中文事件计数，便于观察记录状态。

## 架构

项目由两部分组成：

- Chrome 扩展：注入当前网页，监听点击、DOM Mutation、页面跳转，并采集页面元素。
- 本地 Node 服务：接收扩展上报的数据，写入本机磁盘，并提供控制面板。

这种结构适合追踪当前 Chrome 页面，不需要用自动化浏览器接管账号会话。

## 目录

```text
assets/      图标资源
docs/        调研和使用说明
extension/   Chrome 扩展源码
scripts/     本地收集服务和启动脚本
```

本地运行时会生成以下目录或文件，默认不会提交到 Git：

```text
captures/           每次记录的页面元素、点击、变化、截图
traces/             预留的轨迹目录
collector.*.log     本地服务日志
```

## 启动

需要本机已安装 Node.js。

在 PowerShell 中运行：

```powershell
powershell -ExecutionPolicy Bypass -File "E:\web-element-change-crawler\scripts\start-recorder.ps1"
```

或者双击桌面快捷方式：

```text
C:\Users\FLY\Desktop\网页元素追踪器.lnk
```

启动后打开控制面板：

```text
http://127.0.0.1:58732/
```

## 安装 Chrome 扩展

1. 打开 `chrome://extensions/`。
2. 开启“开发者模式”。
3. 点击“加载已解压的扩展程序”。
4. 选择 `extension/` 目录。
5. 点击浏览器工具栏里的“网页元素追踪器”扩展。

## 使用流程

1. 先启动本地服务。
2. 打开或切换到需要追踪的 Chrome 页面。
3. 在扩展弹窗中点击“启动”。
4. 正常手动点击、输入、滚动和跳转。
5. 完成后在扩展弹窗中点击“停止”。

输出会保存到：

```text
captures/YYYY-MM-DD_HH-mm-ss_manual/
```

主要文件包括：

```text
events.jsonl       全量事件流水
pages.jsonl        页面元素快照索引
clicks.jsonl       人工点击记录
mutations.jsonl    DOM 增量变化
navigation.jsonl   页面跳转记录
screenshots/       可见区域截图
snapshots/         完整页面元素 JSON
session.json       本次记录元信息
```

## 隐私说明

本工具会记录网页结构、可见文本、点击目标和截图。请不要把 `captures/` 上传到公开仓库。

工具默认会屏蔽 password、token、cookie、authorization、secret 等敏感字段，普通输入框值也会记录为 `[masked-input]`。但截图仍可能包含敏感信息，因此截图只应保留在本机。

## 校验

```powershell
npm run check
```

该命令会检查本地服务和扩展脚本的 JavaScript 语法。
