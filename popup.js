import { readBarcodes, prepareZXingModule } from './decoder/reader.js';

const DECODER_BASE = chrome.runtime.getURL('decoder/');
const zxingOverrides = { locateFile: (path) => DECODER_BASE + path };
prepareZXingModule({ overrides: zxingOverrides, fireImmediately: true }).catch(() => {});

const $ = (id) => document.getElementById(id);
const dropzone = $('dropzone');
const statusEl = $('status');
const resultBox = $('result');
const resultText = $('resultText');
const openBtn = $('open');
const historyWrap = $('historyWrap');
const historyList = $('history');

$('pick').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) handleBlob(file);
  e.target.value = '';
});

dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('over');
});
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('over'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('over');
  const file = e.dataTransfer?.files?.[0];
  if (file && file.type.startsWith('image/')) handleBlob(file);
});

document.addEventListener('paste', (e) => {
  const items = [...(e.clipboardData?.items || [])];
  const item = items.find((i) => i.type.startsWith('image/'));
  if (item) {
    const file = item.getAsFile();
    if (file) {
      e.preventDefault();
      handleBlob(file);
    }
  }
});

async function handleBlob(blob) {
  setStatus('识别中…');
  resultBox.hidden = true;
  try {
    const res = await readBarcodes(blob, { formats: ['QRCode'], maxNumberOfSymbols: 1 });
    const first = res[0];
    if (!first || !first.text) {
      setStatus('未识别到二维码', true);
      return;
    }
    const text = first.text.trim();
    showResult(text);
    setStatus('识别成功');
    await addHistory(text, '弹窗/粘贴');
  } catch (err) {
    setStatus('识别失败：' + (err?.message || err), true);
  }
}

function showResult(text) {
  resultText.value = text;
  const link = toOpenableLink(text);
  openBtn.hidden = !link;
  openBtn.dataset.url = link || '';
  resultBox.hidden = false;
}

openBtn.addEventListener('click', () => {
  const url = openBtn.dataset.url;
  if (url) chrome.tabs.create({ url });
});
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(resultText.value);
    setStatus('已复制到剪贴板');
  } catch {
    resultText.select();
    document.execCommand('copy');
    setStatus('已复制到剪贴板');
  }
});

function toOpenableLink(text) {
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) return null;
  try {
    const url = new URL(text);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
  } catch {}
  return null;
}

function setStatus(text, isError) {
  statusEl.textContent = text;
  statusEl.classList.toggle('error', !!isError);
}

async function addHistory(text, source) {
  try {
    const { history = [] } = await chrome.storage.local.get('history');
    history.unshift({ text, time: Date.now(), source });
    await chrome.storage.local.set({ history: history.slice(0, 20) });
    renderHistory(history.slice(0, 20));
  } catch {}
}

async function renderHistory(history) {
  if (!history?.length) {
    historyWrap.hidden = true;
    return;
  }
  historyWrap.hidden = false;
  historyList.textContent = '';
  for (const item of history) {
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.className = 'text';
    span.textContent = item.text;
    span.title = item.text;
    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = formatTime(item.time);
    li.append(span, time);

    const link = toOpenableLink(item.text);
    if (link) {
      const btn = document.createElement('button');
      btn.textContent = '打开';
      btn.addEventListener('click', () => chrome.tabs.create({ url: link }));
      li.append(btn);
    }
    const copy = document.createElement('button');
    copy.textContent = '复制';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(item.text);
        setStatus('已复制到剪贴板');
      } catch {}
    });
    li.append(copy);
    historyList.append(li);
  }
}

function formatTime(ts) {
  const d = new Date(ts);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === now.toDateString()) return hm;
  return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

chrome.storage.local.get('history').then(({ history = [] }) => {
  if (history.length) renderHistory(history.slice(0, 20));
});
