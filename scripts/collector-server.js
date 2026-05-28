const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const CAPTURES_DIR = path.join(ROOT, 'captures');
const PORT = Number(process.env.RECORDER_PORT || 58732);
const MAX_BODY_BYTES = 120 * 1024 * 1024;
const MAX_RECENT_EVENTS = 120;
const EVENT_LABELS = {
  page_snapshot: '页面元素快照',
  click: '人工点击',
  mutation_batch: '元素变化',
  screenshot: '截图',
  navigation: '页面跳转',
  session_start: '会话开始',
  session_stop: '会话停止',
};

const state = {
  active: false,
  session: null,
  eventSeq: 0,
  snapshotSeq: 0,
  screenshotSeq: 0,
  counts: {},
  recentEvents: [],
  startedAt: null,
  stoppedAt: null,
};

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function localTimestamp(date = new Date()) {
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ].join('-') + '_' + [
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('-');
}

function isoNow() {
  return new Date().toISOString();
}

function safeName(value) {
  return String(value || 'item').replace(/[^\w.-]+/g, '_').slice(0, 80);
}

function writeJson(file, value) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8');
}

function appendJsonl(file, value) {
  ensureDir(path.dirname(file));
  fs.appendFileSync(file, JSON.stringify(value) + '\n', 'utf8');
}

function eventLabel(type) {
  return EVENT_LABELS[type] || type || '其他事件';
}

function countsForDisplay() {
  return Object.entries(state.counts).map(([type, count]) => ({
    type,
    label: eventLabel(type),
    count,
  }));
}

function pushRecentEvent(entry) {
  state.recentEvents.push({
    time: isoNow(),
    sessionId: state.session ? state.session.id : null,
    ...entry,
  });
  if (state.recentEvents.length > MAX_RECENT_EVENTS) {
    state.recentEvents.splice(0, state.recentEvents.length - MAX_RECENT_EVENTS);
  }
}

function compactText(value, max = 120) {
  if (value === null || value === undefined) return '';
  const text = String(value).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

function urlTail(value) {
  if (!value) return '';
  try {
    const parsed = new URL(value);
    return `${parsed.host}${parsed.pathname}${parsed.search}`.slice(0, 160);
  } catch (error) {
    return compactText(value, 160);
  }
}

function buildRecentEvent(compact) {
  const type = compact.type || 'event';
  const label = eventLabel(type);
  const base = {
    eventSeq: compact.eventSeq,
    type,
    label,
    url: compact.url || null,
    title: compact.title || null,
    path: compact.snapshotPath || compact.screenshotPath || null,
  };

  if (type === 'page_snapshot') {
    const summary = compact.snapshotSummary || {};
    return {
      ...base,
      summary: `${label}：${compactText(summary.title || compact.title || '无标题')}，元素 ${summary.elementCount || 0} 个，${urlTail(summary.url || compact.url)}`,
    };
  }

  if (type === 'click') {
    const target = compact.target || {};
    const name = compactText(target.text || target.ariaLabel || target.id || target.selector || target.tag || '未知元素');
    const point = Number.isFinite(compact.clientX) && Number.isFinite(compact.clientY)
      ? `，坐标 (${compact.clientX}, ${compact.clientY})`
      : '';
    return {
      ...base,
      summary: `${label}：${target.tag || '元素'} ${name}${point}`,
    };
  }

  if (type === 'mutation_batch') {
    return {
      ...base,
      summary: `${label}：本批 ${compact.recordCount || 0} 条变化，丢弃 ${compact.droppedCount || 0} 条`,
    };
  }

  if (type === 'screenshot') {
    return {
      ...base,
      summary: `${label}：${compact.reason || '页面截图'}，${compact.screenshotPath || '已保存'}`,
    };
  }

  if (type === 'navigation') {
    return {
      ...base,
      summary: `${label}：${urlTail(compact.from || compact.url)} -> ${urlTail(compact.to || compact.url)}`,
    };
  }

  return {
    ...base,
    summary: `${label}：${urlTail(compact.url || '')}`,
  };
}

function publicSession(session) {
  if (!session) return null;
  return {
    id: session.id,
    dir: session.dir,
    relativeDir: path.relative(ROOT, session.dir),
    startedAt: session.startedAt,
    stoppedAt: session.stoppedAt || null,
  };
}

function statusPayload(extra = {}) {
  return {
    ok: true,
    pid: process.pid,
    port: PORT,
    root: ROOT,
    active: state.active,
    session: publicSession(state.session),
    counts: state.counts,
    countsZh: countsForDisplay(),
    recentEvents: state.recentEvents,
    startedAt: state.startedAt,
    stoppedAt: state.stoppedAt,
    ...extra,
  };
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

function sendHtml(res, html) {
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(html);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request body is too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(new Error(`Invalid JSON: ${error.message}`));
      }
    });
    req.on('error', reject);
  });
}

function beginSession(label) {
  if (state.active && state.session) {
    return state.session;
  }

  const id = `${localTimestamp()}_${safeName(label || 'manual')}`;
  const dir = path.join(CAPTURES_DIR, id);
  ensureDir(path.join(dir, 'snapshots'));
  ensureDir(path.join(dir, 'screenshots'));

  state.active = true;
  state.eventSeq = 0;
  state.snapshotSeq = 0;
  state.screenshotSeq = 0;
  state.counts = {};
  state.recentEvents = [];
  state.startedAt = isoNow();
  state.stoppedAt = null;
  state.session = {
    id,
    dir,
    startedAt: state.startedAt,
    stoppedAt: null,
  };

  writeJson(path.join(dir, 'session.json'), {
    id,
    startedAt: state.startedAt,
    root: ROOT,
    format: {
      events: 'events.jsonl',
      pages: 'pages.jsonl',
      clicks: 'clicks.jsonl',
      mutations: 'mutations.jsonl',
      screenshots: 'screenshots.jsonl',
      snapshots: 'snapshots/*.json',
    },
  });

  appendJsonl(path.join(dir, 'events.jsonl'), {
    type: 'session_start',
    eventSeq: ++state.eventSeq,
    serverReceivedAt: state.startedAt,
    sessionId: id,
  });
  pushRecentEvent({
    eventSeq: state.eventSeq,
    type: 'session_start',
    label: eventLabel('session_start'),
    summary: `会话开始：${id}`,
  });

  return state.session;
}

function stopSession() {
  if (!state.session) {
    state.active = false;
    state.stoppedAt = isoNow();
    return;
  }

  state.active = false;
  state.stoppedAt = isoNow();
  state.session.stoppedAt = state.stoppedAt;

  appendJsonl(path.join(state.session.dir, 'events.jsonl'), {
    type: 'session_stop',
    eventSeq: ++state.eventSeq,
    serverReceivedAt: state.stoppedAt,
    sessionId: state.session.id,
  });
  pushRecentEvent({
    eventSeq: state.eventSeq,
    type: 'session_stop',
    label: eventLabel('session_stop'),
    summary: `会话停止：${state.session.id}`,
  });

  writeJson(path.join(state.session.dir, 'session.json'), {
    id: state.session.id,
    startedAt: state.session.startedAt,
    stoppedAt: state.session.stoppedAt,
    root: ROOT,
    counts: state.counts,
  });
}

function saveScreenshot(event) {
  const dataUrl = event.screenshotDataUrl;
  if (!dataUrl || typeof dataUrl !== 'string') return null;

  const match = /^data:image\/png;base64,(.+)$/i.exec(dataUrl);
  if (!match) return null;

  const fileName = `${String(++state.screenshotSeq).padStart(6, '0')}_${safeName(event.reason || event.type || 'screenshot')}.png`;
  const file = path.join(state.session.dir, 'screenshots', fileName);
  fs.writeFileSync(file, Buffer.from(match[1], 'base64'));
  return path.relative(state.session.dir, file);
}

function persistEvent(rawEvent) {
  if (!state.active || !state.session) {
    return { ignored: true, reason: 'no_active_session' };
  }

  const event = {
    ...rawEvent,
    eventSeq: ++state.eventSeq,
    serverReceivedAt: isoNow(),
    sessionId: state.session.id,
  };

  const type = safeName(event.type || 'event');
  state.counts[type] = (state.counts[type] || 0) + 1;

  const compact = { ...event };
  delete compact.screenshotDataUrl;

  if (event.screenshotDataUrl) {
    const screenshotPath = saveScreenshot(event);
    if (screenshotPath) compact.screenshotPath = screenshotPath;
  }

  if (event.snapshot && typeof event.snapshot === 'object') {
    const fileName = `${String(++state.snapshotSeq).padStart(6, '0')}_${safeName(event.reason || 'page')}.json`;
    const snapshotPath = path.join(state.session.dir, 'snapshots', fileName);
    writeJson(snapshotPath, {
      sessionId: state.session.id,
      eventId: event.eventId || null,
      capturedAt: event.capturedAt || event.clientTime || event.serverReceivedAt,
      url: event.url || event.snapshot.url || null,
      title: event.title || event.snapshot.title || null,
      reason: event.reason || null,
      snapshot: event.snapshot,
    });
    compact.snapshotPath = path.relative(state.session.dir, snapshotPath);
    compact.snapshotSummary = {
      url: event.snapshot.url || event.url || null,
      title: event.snapshot.title || event.title || null,
      frameUrl: event.snapshot.frameUrl || null,
      elementCount: Array.isArray(event.snapshot.elements) ? event.snapshot.elements.length : 0,
      viewport: event.snapshot.viewport || null,
    };
    delete compact.snapshot;
  }

  appendJsonl(path.join(state.session.dir, 'events.jsonl'), compact);

  if (type === 'page_snapshot') {
    appendJsonl(path.join(state.session.dir, 'pages.jsonl'), compact);
  } else if (type === 'click') {
    appendJsonl(path.join(state.session.dir, 'clicks.jsonl'), compact);
  } else if (type === 'mutation_batch') {
    appendJsonl(path.join(state.session.dir, 'mutations.jsonl'), compact);
  } else if (type === 'screenshot') {
    appendJsonl(path.join(state.session.dir, 'screenshots.jsonl'), compact);
  } else if (type === 'navigation') {
    appendJsonl(path.join(state.session.dir, 'navigation.jsonl'), compact);
  }

  pushRecentEvent(buildRecentEvent(compact));

  return {
    ignored: false,
    eventSeq: compact.eventSeq,
    type,
    snapshotPath: compact.snapshotPath || null,
    screenshotPath: compact.screenshotPath || null,
  };
}

function dashboardHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>网页元素追踪器</title>
  <style>
    :root {
      color-scheme: light;
      font-family: "Microsoft YaHei", "Segoe UI", sans-serif;
      background: #f5f7fb;
      color: #1f2937;
    }
    * { box-sizing: border-box; }
    body { margin: 0; }
    main { max-width: 980px; margin: 0 auto; padding: 28px 20px 48px; }
    h1 { margin: 0 0 8px; font-size: 26px; line-height: 1.25; }
    p { line-height: 1.7; }
    .bar {
      display: flex;
      gap: 12px;
      flex-wrap: wrap;
      align-items: center;
      margin: 20px 0;
    }
    button {
      border: 1px solid #1f2937;
      background: #1f2937;
      color: white;
      border-radius: 6px;
      padding: 9px 14px;
      font-size: 14px;
      cursor: pointer;
    }
    button.secondary {
      background: white;
      color: #1f2937;
      border-color: #cbd5e1;
    }
    button.danger {
      background: #b91c1c;
      border-color: #b91c1c;
    }
    button:disabled { opacity: .55; cursor: not-allowed; }
    .status {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px;
      margin-top: 16px;
    }
    .panel {
      background: white;
      border: 1px solid #e5e7eb;
      border-radius: 8px;
      padding: 16px;
    }
    .label { color: #64748b; font-size: 13px; margin-bottom: 6px; }
    .value { font-family: Consolas, monospace; word-break: break-all; }
    .active { color: #047857; font-weight: 700; }
    .inactive { color: #9f1239; font-weight: 700; }
    code {
      background: #eef2ff;
      padding: 2px 5px;
      border-radius: 4px;
      word-break: break-all;
    }
    ol { line-height: 1.75; padding-left: 22px; }
    pre {
      white-space: pre-wrap;
      background: #111827;
      color: #e5e7eb;
      padding: 14px;
      border-radius: 8px;
      overflow: auto;
    }
    .counts-list {
      display: grid;
      gap: 6px;
      font-family: "Microsoft YaHei", "Segoe UI", sans-serif;
    }
    .count-row {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      padding: 6px 0;
      border-bottom: 1px solid #eef2f7;
    }
    .count-row:last-child { border-bottom: 0; }
    .count-number {
      font-family: Consolas, monospace;
      font-weight: 700;
      color: #0f766e;
    }
    .live-log {
      height: 280px;
      overflow-y: auto;
      border: 1px solid #e5e7eb;
      background: #0f172a;
      color: #e5e7eb;
      border-radius: 8px;
      padding: 10px;
      font-family: Consolas, "Microsoft YaHei", monospace;
      font-size: 12px;
      line-height: 1.55;
    }
    .log-entry {
      padding: 8px 6px;
      border-bottom: 1px solid rgba(148, 163, 184, .22);
    }
    .log-entry:last-child { border-bottom: 0; }
    .log-meta {
      color: #93c5fd;
      margin-bottom: 2px;
    }
    .log-summary {
      color: #f8fafc;
      word-break: break-word;
    }
    .empty {
      color: #94a3b8;
      padding: 8px 6px;
    }
  </style>
</head>
<body>
<main>
  <h1>网页元素追踪器</h1>
  <p>这个界面控制本地收集服务。要追踪当前 Chrome 页面，请先加载本地扩展，再用扩展弹窗或本页面启动记录。</p>

  <div class="bar">
    <button id="start">启动记录</button>
    <button id="stop" class="secondary">停止记录</button>
    <button id="shutdown" class="danger">关闭本地服务</button>
  </div>

  <section class="status">
    <div class="panel">
      <div class="label">记录状态</div>
      <div id="active" class="value">读取中...</div>
    </div>
    <div class="panel">
      <div class="label">当前 Session</div>
      <div id="session" class="value">-</div>
    </div>
    <div class="panel">
      <div class="label">输出目录</div>
      <div id="dir" class="value">-</div>
    </div>
    <div class="panel">
      <div class="label">事件计数</div>
      <div id="counts" class="value">-</div>
    </div>
  </section>

  <section class="panel" style="margin-top:16px">
    <h2 style="font-size:18px;margin-top:0">实时抓取内容</h2>
    <div id="live-log" class="live-log">
      <div class="empty">等待抓取事件...</div>
    </div>
  </section>

  <section class="panel" style="margin-top:16px">
    <div class="label">扩展安装路径</div>
    <div class="value"><code>${path.join(ROOT, 'extension')}</code></div>
  </section>

  <section class="panel" style="margin-top:16px">
    <h2 style="font-size:18px;margin-top:0">使用步骤</h2>
    <ol>
      <li>打开 Chrome 的 <code>chrome://extensions/</code>，开启开发者模式。</li>
      <li>点击“加载已解压的扩展程序”，选择 <code>${path.join(ROOT, 'extension')}</code>。</li>
      <li>点击工具栏里的“网页元素追踪器”扩展图标，启动记录。</li>
      <li>回到你当前打开的网页，正常点击、输入、切换页面。</li>
      <li>完成后在扩展弹窗或本页面点击停止记录。</li>
    </ol>
  </section>

  <section class="panel" style="margin-top:16px">
    <h2 style="font-size:18px;margin-top:0">保存内容</h2>
    <pre>pages.jsonl       每页完整元素快照索引
clicks.jsonl      每次人工点击的目标元素
mutations.jsonl   点击和页面变化导致的 DOM 增量变化
navigation.jsonl  页面跳转或 SPA 路由变化
screenshots/      页面和点击时的可见区域截图
snapshots/        每页完整元素 JSON</pre>
  </section>
</main>
<script>
async function request(path, method = 'GET') {
  const response = await fetch(path, { method });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}
function formatTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString('zh-CN', { hour12: false });
}
function renderCounts(countsZh) {
  const counts = document.getElementById('counts');
  counts.className = 'counts-list';
  counts.replaceChildren();
  if (!countsZh || countsZh.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '暂无事件';
    counts.appendChild(empty);
    return;
  }
  for (const item of countsZh) {
    const row = document.createElement('div');
    row.className = 'count-row';
    const label = document.createElement('span');
    label.textContent = item.label || item.type || '其他事件';
    const number = document.createElement('span');
    number.className = 'count-number';
    number.textContent = item.count;
    row.append(label, number);
    counts.appendChild(row);
  }
}
function renderRecentEvents(events) {
  const log = document.getElementById('live-log');
  const shouldStickToBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.replaceChildren();
  if (!events || events.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '等待抓取事件...';
    log.appendChild(empty);
    return;
  }
  for (const event of events) {
    const entry = document.createElement('div');
    entry.className = 'log-entry';
    const meta = document.createElement('div');
    meta.className = 'log-meta';
    meta.textContent = formatTime(event.time) + ' #' + (event.eventSeq || '-') + ' ' + (event.label || event.type || '事件');
    const summary = document.createElement('div');
    summary.className = 'log-summary';
    summary.textContent = event.summary || '';
    entry.append(meta, summary);
    if (event.path) {
      const pathLine = document.createElement('div');
      pathLine.className = 'log-meta';
      pathLine.textContent = '保存位置：' + event.path;
      entry.appendChild(pathLine);
    }
    log.appendChild(entry);
  }
  if (shouldStickToBottom) {
    log.scrollTop = log.scrollHeight;
  }
}
function render(status) {
  document.getElementById('active').textContent = status.active ? '记录中' : '未记录';
  document.getElementById('active').className = status.active ? 'value active' : 'value inactive';
  document.getElementById('session').textContent = status.session ? status.session.id : '-';
  document.getElementById('dir').textContent = status.session ? status.session.dir : '-';
  renderCounts(status.countsZh || []);
  renderRecentEvents(status.recentEvents || []);
  document.getElementById('start').disabled = status.active;
  document.getElementById('stop').disabled = !status.active;
}
async function refresh() {
  try {
    render(await request('/api/status'));
  } catch (error) {
    document.getElementById('active').textContent = '服务异常：' + error.message;
  }
}
document.getElementById('start').addEventListener('click', async () => {
  await request('/api/session/start', 'POST');
  await refresh();
});
document.getElementById('stop').addEventListener('click', async () => {
  await request('/api/session/stop', 'POST');
  await refresh();
});
document.getElementById('shutdown').addEventListener('click', async () => {
  await request('/api/server/shutdown', 'POST');
  document.body.innerHTML = '<main><h1>本地服务已关闭</h1></main>';
});
refresh();
setInterval(refresh, 1200);
</script>
</body>
</html>`;
}

async function handleRequest(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const requestUrl = new URL(req.url, `http://127.0.0.1:${PORT}`);

  try {
    if (req.method === 'GET' && requestUrl.pathname === '/') {
      sendHtml(res, dashboardHtml());
      return;
    }

    if (req.method === 'GET' && requestUrl.pathname === '/favicon.ico') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
      res.end();
      return;
    }

    if (req.method === 'GET' && requestUrl.pathname === '/api/status') {
      sendJson(res, 200, statusPayload());
      return;
    }

    if (req.method === 'POST' && requestUrl.pathname === '/api/session/start') {
      const body = await readBody(req).catch(() => ({}));
      beginSession(body.label);
      sendJson(res, 200, statusPayload({ started: true }));
      return;
    }

    if (req.method === 'POST' && requestUrl.pathname === '/api/session/stop') {
      stopSession();
      sendJson(res, 200, statusPayload({ stopped: true }));
      return;
    }

    if (req.method === 'POST' && requestUrl.pathname === '/api/event') {
      const body = await readBody(req);
      const result = persistEvent(body);
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    if (req.method === 'POST' && requestUrl.pathname === '/api/server/shutdown') {
      stopSession();
      sendJson(res, 200, { ok: true, shuttingDown: true });
      setTimeout(() => process.exit(0), 200);
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (error) {
    sendJson(res, 500, { ok: false, error: error.message });
  }
}

ensureDir(CAPTURES_DIR);

const server = http.createServer((req, res) => {
  handleRequest(req, res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Manual recorder collector listening at http://127.0.0.1:${PORT}/`);
  console.log(`Output root: ${CAPTURES_DIR}`);
});

process.on('SIGINT', () => {
  stopSession();
  process.exit(0);
});

process.on('SIGTERM', () => {
  stopSession();
  process.exit(0);
});
