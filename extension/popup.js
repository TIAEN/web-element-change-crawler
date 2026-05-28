async function send(message) {
  return chrome.runtime.sendMessage(message);
}

function setText(id, value) {
  document.getElementById(id).textContent = value;
}

function render(response) {
  const result = response && response.result ? response.result : response;
  const status = result && result.status ? result.status : null;
  const recording = Boolean(result && result.recording);
  const reachable = Boolean(result && result.collectorReachable);
  const statusEl = document.getElementById('status');

  if (!reachable) {
    statusEl.textContent = '本地服务未启动';
    statusEl.className = 'status inactive';
    setText('session', '-');
    document.getElementById('start').disabled = true;
    document.getElementById('stop').disabled = true;
    document.getElementById('capture').disabled = true;
    return;
  }

  statusEl.textContent = recording ? '记录中' : '未记录';
  statusEl.className = recording ? 'status active' : 'status inactive';
  setText('session', status && status.session ? status.session.id : '-');
  document.getElementById('start').disabled = recording;
  document.getElementById('stop').disabled = !recording;
  document.getElementById('capture').disabled = !recording;
}

async function refresh() {
  try {
    render(await send({ type: 'getStatus' }));
  } catch (error) {
    render({ collectorReachable: false, error: error.message });
  }
}

document.getElementById('start').addEventListener('click', async () => {
  render(await send({ type: 'startRecording' }));
  await refresh();
});

document.getElementById('stop').addEventListener('click', async () => {
  render(await send({ type: 'stopRecording' }));
  await refresh();
});

document.getElementById('capture').addEventListener('click', async () => {
  await send({ type: 'captureCurrentPage' });
  await refresh();
});

document.getElementById('dashboard').addEventListener('click', () => {
  chrome.tabs.create({ url: 'http://127.0.0.1:58732/' });
});

refresh();
