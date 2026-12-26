import { readBarcodes, prepareZXingModule } from './decoder/reader.js';

const MENU_ID = 'qr-open-image';
const DECODER_BASE = chrome.runtime.getURL('decoder/');
const zxingOverrides = { locateFile: (path) => DECODER_BASE + path };

// 扩展装载即预热 wasm（本地文件，不走 CDN），点击右键时无需再等冷启动
prepareZXingModule({ overrides: zxingOverrides, fireImmediately: true }).catch((err) => {
  console.warn('[qr-open] zxing warmup failed:', err);
});

const MAX_CACHE = 100;
const cache = new Map(); // srcUrl -> text | null

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: '识别二维码并打开',
      contexts: ['image'],
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !info.srcUrl) return;
  handleImageUrl(info.srcUrl, tab).catch((err) => {
    console.error('[qr-open] decode failed:', err);
    fail(tab?.id, '识别失败：' + (err?.message || err));
  });
});

async function handleImageUrl(srcUrl, tab) {
  const tabId = tab?.id;
  setBadge(tabId, '…', '#555555');
  const text = await recognize(srcUrl, tabId);
  if (!text) {
    fail(tabId, '未识别到二维码');
    return;
  }
  const link = toOpenableLink(text);
  if (link) {
    await chrome.tabs.create({ url: link });
    flashBadge(tabId, '✓', '#1a7f37');
    return;
  }
  await saveHistory({ text, time: Date.now(), source: '右键图片', link: null });
  flashBadge(tabId, '!', '#b45309');
  notify('识别结果（非链接）', text.slice(0, 200), '可在扩展弹窗中查看/复制');
}

async function recognize(srcUrl, tabId) {
  if (cache.has(srcUrl)) return cache.get(srcUrl);

  let blob;
  if (srcUrl.startsWith('blob:')) {
    const dataUrl = await blobUrlFromPage(srcUrl, tabId);
    if (!dataUrl) throw new Error('无法读取页面内 blob 图片');
    blob = await (await fetch(dataUrl)).blob();
  } else {
    let res = await fetch(srcUrl, { credentials: 'omit' });
    if (!res.ok) res = await fetch(srcUrl, { credentials: 'include' });
    if (!res.ok) throw new Error('图片下载失败 HTTP ' + res.status);
    blob = await res.blob();
  }
  if (blob.size > 30 * 1024 * 1024) throw new Error('图片过大（>30MB）');

  const result = await decodeBlob(blob);
  const text = result ? String(result.text || '').trim() : null;
  cacheSet(srcUrl, text || null);
  return text || null;
}

async function decodeBlob(blob) {
  const base = { formats: ['QRCode'], maxNumberOfSymbols: 1 };
  // 第一档：标准对齐图，最快
  let res = await readBarcodes(blob, {
    ...base,
    tryHarder: false,
    tryRotate: false,
    tryInvert: false,
    tryDownscale: false,
  });
  if (res.length) return res[0];
  // 第二档：旋转 / 反色 / 低对比度
  res = await readBarcodes(blob, {
    ...base,
    tryHarder: true,
    tryRotate: true,
    tryInvert: true,
    tryDownscale: true,
    maxNumberOfSymbols: 3,
  });
  return res[0] || null;
}

async function blobUrlFromPage(srcUrl, tabId) {
  if (tabId == null) return null;
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (url) => {
        const img = [...document.images].find(
          (i) => i.currentSrc === url || i.src === url
        );
        if (!img || !img.naturalWidth) return null;
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          canvas.getContext('2d').drawImage(img, 0, 0);
          return canvas.toDataURL('image/png');
        } catch {
          return null;
        }
      },
      args: [srcUrl],
    });
    return injection?.result || null;
  } catch {
    return null;
  }
}

function toOpenableLink(text) {
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) return null;
  try {
    const url = new URL(text);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
  } catch {}
  return null;
}

function cacheSet(key, value) {
  if (cache.size >= MAX_CACHE) {
    cache.delete(cache.keys().next().value);
  }
  cache.set(key, value);
}

function fail(tabId, message) {
  flashBadge(tabId, '✗', '#b91c1c');
  notify('QR Open', message);
}

function flashBadge(tabId, text, color) {
  if (tabId == null) return;
  try {
    chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
    chrome.action.setBadgeText({ tabId, text }).catch(() => {});
    setTimeout(() => {
      chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
    }, 2000);
  } catch {}
}

function setBadge(tabId, text, color) {
  if (tabId == null) return;
  try {
    chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
    chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  } catch {}
}

function notify(title, message, contextMessage) {
  chrome.notifications.create('', {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title,
    message,
    contextMessage,
  }).catch(() => {});
}

// exported for tests / debugging
async function saveHistory(entry) {
  try {
    const { history = [] } = await chrome.storage.local.get('history');
    history.unshift(entry);
    await chrome.storage.local.set({ history: history.slice(0, 20) });
  } catch (err) {
    console.warn('[qr-open] saveHistory failed:', err);
  }
}

export { recognize, decodeBlob, toOpenableLink, handleImageUrl };

// debug/test hook
globalThis.__qrOpen = { recognize, decodeBlob, toOpenableLink, handleImageUrl };
