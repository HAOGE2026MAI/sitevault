// Shared UI helpers for the popup and the manager page.

import { icon } from './icons.js';
import { generateTotp, groupCode } from '../lib/totp.js';
import { siteInitial, hueForSite } from '../lib/sites.js';

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function attr(value) {
  return escapeHtml(value).split('\r').join('&#13;').split('\n').join('&#10;');
}

export async function send(type, payload = {}) {
  let response;
  try {
    response = await chrome.runtime.sendMessage({ type, ...payload });
  } catch (error) {
    throw new Error('无法连接扩展后台，请重新加载扩展');
  }
  if (!response) {
    throw new Error('扩展后台没有响应');
  }
  if (!response.ok) {
    const error = new Error(response.error?.message || '操作失败');
    error.code = response.error?.code || 'ERROR';
    throw error;
  }
  return response;
}

let toastTimer = 0;

export function toast(message, kind = 'info', duration = 2600) {
  const el = document.getElementById('toast');
  if (!el) {
    return;
  }
  el.textContent = message;
  el.className = `toast toast-${kind}`;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.classList.remove('show');
    window.setTimeout(() => {
      el.hidden = true;
    }, 220);
  }, duration);
}

const clipboardTimers = new Map();

export async function copyText(text, { label = '已复制', clearAfter = 20 } = {}) {
  const value = String(text ?? '');
  if (!value) {
    toast('没有可复制的内容', 'warn');
    return false;
  }
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    toast('复制失败，请检查剪贴板权限', 'error');
    return false;
  }
  if (label) {
    toast(clearAfter > 0 ? `${label} · ${clearAfter} 秒后自动清除` : label, 'success');
  }
  if (clearAfter > 0) {
    const key = 'clipboard';
    if (clipboardTimers.has(key)) {
      clearTimeout(clipboardTimers.get(key));
    }
    clipboardTimers.set(
      key,
      window.setTimeout(async () => {
        clipboardTimers.delete(key);
        try {
          const current = await navigator.clipboard.readText();
          if (current === value) {
            await navigator.clipboard.writeText('');
          }
        } catch {
          // Clipboard read permission may be denied; leave it untouched.
        }
      }, clearAfter * 1000)
    );
  }
  return true;
}

function faviconUrl(url, size) {
  if (!url) {
    return '';
  }
  try {
    if (typeof chrome === 'undefined' || !chrome.runtime?.getURL) {
      return '';
    }
    const iconSize = Math.min(128, Math.max(32, Math.round(size * 2)));
    return chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(url)}&size=${iconSize}`);
  } catch {
    return '';
  }
}

function assetUrl(path) {
  if (!path) {
    return '';
  }
  if (path.startsWith('data:')) {
    return path;
  }
  try {
    return typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL(path) : '';
  } catch {
    return '';
  }
}

export function avatarHtml({
  site = '',
  url = '',
  size = 32,
  className = '',
  logo = '',
  allowFavicon = true,
} = {}) {
  const letter = siteInitial(site);
  const hue = hueForSite(site);
  const pageUrl = url || (site ? `https://${site}` : '');
  const src = assetUrl(logo) || (allowFavicon ? faviconUrl(pageUrl, size) : '');
  return `<span class="avatar ${className}" style="--hue:${hue};--avatar-size:${size}px" aria-hidden="true">
    <span class="avatar-letter">${escapeHtml(letter)}</span>
    ${src ? `<img data-avatar-img src="${escapeHtml(src)}" alt="" loading="lazy" decoding="async">` : ''}
  </span>`;
}

export function bindAvatars(root = document) {
  root.querySelectorAll('img[data-avatar-img]').forEach((img) => {
    if (img.dataset.avatarBound === '1') {
      return;
    }
    img.dataset.avatarBound = '1';
    const drop = () => img.remove();
    img.addEventListener('error', drop, { once: true });
    // A favicon may already have failed before this binding ran.
    if (img.complete && img.naturalWidth === 0) {
      drop();
    }
  });
}

export async function resizeImageFile(file, size = 96) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close?.();
    throw new Error('无法处理图片');
  }
  const scale = Math.min(size / bitmap.width, size / bitmap.height);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  ctx.drawImage(bitmap, Math.round((size - width) / 2), Math.round((size - height) / 2), width, height);
  bitmap.close?.();
  return canvas.toDataURL('image/png');
}

export function applyTheme(theme = 'system') {
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const resolved = theme === 'system' ? (prefersDark ? 'dark' : 'light') : theme;
  document.documentElement.dataset.theme = resolved;
  return resolved;
}

export function formatRelative(iso) {
  if (!iso) {
    return '';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const diff = Date.now() - date.getTime();
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) {
    return '刚刚';
  }
  if (diff < hour) {
    return `${Math.floor(diff / minute)} 分钟前`;
  }
  if (diff < day) {
    return `${Math.floor(diff / hour)} 小时前`;
  }
  if (diff < 7 * day) {
    return `${Math.floor(diff / day)} 天前`;
  }
  return date.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

export function formatTime(iso) {
  if (!iso) {
    return '';
  }
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/**
 * Live TOTP renderer. Register DOM refs per entry; the controller updates codes
 * once per time step and the countdown at 4 fps.
 */
export function createTotpController({ mode = 'ondemand', visibleMs = 30000 } = {}) {
  let currentMode = mode === 'always' ? 'always' : 'ondemand';
  let targets = new Map();
  let timer = null;
  let generation = 0;
  let onCode = null;

  function clearHideTimer(item) {
    if (item.hideTimer) {
      window.clearTimeout(item.hideTimer);
      item.hideTimer = null;
    }
  }

  function paintPlaceholder(item) {
    const { codeEl, secondsEl, barEl, stripEl } = item.refs;
    if (codeEl) {
      codeEl.classList.add('placeholder');
      codeEl.classList.remove('expiring', 'invalid');
      codeEl.textContent = '点击查看验证码';
    }
    if (secondsEl) {
      secondsEl.textContent = '查看';
    }
    if (barEl) {
      barEl.style.setProperty('--remain', '0');
    }
    if (stripEl) {
      stripEl.classList.remove('revealed');
      stripEl.title = '点击查看验证码';
      stripEl.setAttribute('aria-label', '查看验证码');
    }
  }

  function paintRevealed(item) {
    const { codeEl, stripEl } = item.refs;
    codeEl?.classList.remove('placeholder');
    if (stripEl) {
      stripEl.classList.add('revealed');
      stripEl.title = '点击复制验证码';
      stripEl.setAttribute('aria-label', '复制验证码');
    }
  }

  function paintWindow(item, nowSeconds) {
    const step = item.settings.step;
    const remaining = step - (nowSeconds % step);
    const { codeEl, secondsEl, barEl } = item.refs;
    if (secondsEl) {
      secondsEl.textContent = `${Math.max(1, Math.ceil(remaining))}s`;
    }
    if (barEl) {
      barEl.style.setProperty('--remain', String(Math.max(0, remaining / step)));
    }
    codeEl?.classList.toggle('expiring', remaining <= 5);
    return { counter: Math.floor(nowSeconds / step), remaining };
  }

  function clear() {
    for (const item of targets.values()) {
      clearHideTimer(item);
    }
    generation += 1;
    targets = new Map();
  }

  function add(key, settings, refs) {
    if (!settings || !refs?.codeEl) {
      return;
    }
    const item = {
      settings,
      refs,
      counter: -1,
      code: '',
      failed: false,
      revealed: currentMode === 'always',
      hideTimer: null,
    };
    targets.set(key, item);
    if (item.revealed) {
      paintRevealed(item);
    } else {
      paintPlaceholder(item);
    }
  }

  async function compute(key, item) {
    const gen = generation;
    const nowSeconds = Date.now() / 1000;
    const { counter } = paintWindow(item, nowSeconds);
    item.counter = counter;
    try {
      const code = await generateTotp(item.settings, nowSeconds);
      if (gen !== generation || targets.get(key) !== item) {
        return '';
      }
      item.code = code;
      item.failed = false;
      if (item.refs.codeEl?.isConnected) {
        item.refs.codeEl.textContent = groupCode(code);
        item.refs.codeEl.classList.remove('invalid', 'placeholder');
      }
      if (onCode) {
        onCode(key, code);
      }
      return code;
    } catch {
      if (gen !== generation || targets.get(key) !== item) {
        return '';
      }
      item.failed = true;
      item.code = '';
      if (item.refs.codeEl?.isConnected) {
        item.refs.codeEl.textContent = '密钥错误';
        item.refs.codeEl.classList.add('invalid');
        item.refs.codeEl.classList.remove('placeholder');
      }
      return '';
    }
  }

  function hide(item) {
    clearHideTimer(item);
    item.revealed = false;
    item.code = '';
    item.counter = -1;
    item.failed = false;
    paintPlaceholder(item);
  }

  async function reveal(key) {
    const item = targets.get(key);
    if (!item) {
      return '';
    }
    item.revealed = true;
    clearHideTimer(item);
    paintRevealed(item);
    const code = await compute(key, item);
    if (!item.revealed || !code) {
      return code;
    }
    item.hideTimer = window.setTimeout(() => {
      if (targets.get(key) === item) {
        hide(item);
      }
    }, visibleMs);
    return code;
  }

  async function tick() {
    const nowSeconds = Date.now() / 1000;
    const tasks = [];
    for (const [key, item] of targets) {
      if (!item.revealed) {
        continue;
      }
      const { counter } = paintWindow(item, nowSeconds);
      if (counter === item.counter) {
        continue;
      }
      tasks.push(compute(key, item));
    }
    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  }

  function start() {
    if (!timer) {
      timer = window.setInterval(() => {
        tick().catch(() => {});
      }, 250);
    }
    tick().catch(() => {});
  }

  function stop() {
    if (timer) {
      window.clearInterval(timer);
      timer = null;
    }
    generation += 1;
  }

  function setMode(nextMode) {
    currentMode = nextMode === 'always' ? 'always' : 'ondemand';
    for (const item of targets.values()) {
      if (currentMode === 'always') {
        item.revealed = true;
        item.counter = -1;
        paintRevealed(item);
      } else {
        hide(item);
      }
    }
    tick().catch(() => {});
  }

  function isRevealed(key) {
    return Boolean(targets.get(key)?.revealed);
  }

  function getCode(key) {
    const item = targets.get(key);
    return item?.revealed ? item.code || '' : '';
  }

  return {
    clear,
    add,
    start,
    stop,
    tick,
    reveal,
    isRevealed,
    getCode,
    setMode,
    setOnCode(fn) {
      onCode = fn;
    },
  };
}

export function emptyState({ iconName = 'shield', title, message, action = '' }) {
  return `<div class="empty">
    <div class="empty-icon">${icon(iconName, 34)}</div>
    <h2>${escapeHtml(title)}</h2>
    <p>${escapeHtml(message)}</p>
    ${action}
  </div>`;
}

export function spinner(label = '处理中…') {
  return `<span class="spinner" aria-hidden="true"></span><span>${escapeHtml(label)}</span>`;
}
