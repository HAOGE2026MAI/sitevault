import { icon } from './icons.js';
import {
  $,
  escapeHtml,
  attr,
  send,
  toast,
  copyText,
  avatarHtml,
  bindAvatars,
  applyTheme,
  formatTime,
  createTotpController,
  spinner,
  resizeImageFile,
} from './common.js';
import {
  parseSettings,
  settingsToUri,
  generateTotp,
  describeSettings,
  isOtpAuthUri,
  getEncoderByName,
} from '../lib/totp.js';
import { generatePassword, passwordStrength } from '../lib/password.js';
import { siteKeyOf, normalizeUrlInput } from '../lib/sites.js';
import { sanitizeBase32, stripBase32Padding } from '../lib/base32.js';
import { bytesToBase64, base64ToBytes } from '../lib/bytes.js';
import { openModal, closeModal, confirmDialog, isModalOpen } from './modal.js';
import { openPresetPicker } from './preset-picker.js';
import { openPresetManager } from './preset-manager.js';
import { storeBackupHandle } from '../lib/backup-store.js';
import {
  SITE_PRESETS,
  DEFAULT_CATEGORIES,
  categoryLabel,
  categoryColor,
  matchPresetForUrl,
  mergePresets,
} from '../lib/presets.js';
import qrcode from 'qrcode-generator';
import jsQR from 'jsqr';

const UNCATEGORIZED = '未分类';
const ALGORITHMS = ['SHA1', 'SHA256', 'SHA512'];

const state = {
  status: null,
  meta: null,
  entries: [],
  settings: {},
  query: '',
  selectedSite: null,
  selectedId: null,
  draft: null,
  dirty: false,
  pendingRoute: null,
  secretRevealed: false,
  viewMode: 'cards',
  tableSort: { key: 'site', dir: 1 },
  presets: SITE_PRESETS,
  presetStore: { custom: [], overrides: {}, categories: DEFAULT_CATEGORIES },
  totp: createTotpController(),
};

let lastActivityPing = 0;

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */

async function bootstrap() {
  wireStaticUi();
  wireEvents();

  let status;
  try {
    status = await send('vault.status');
  } catch (error) {
    showFatal(error.message);
    return;
  }
  applyState(status);
  try {
    const presetResponse = await send('presets.get');
    applyPresetStore(presetResponse.store);
  } catch {
    applyPresetStore({ custom: [], overrides: {}, categories: DEFAULT_CATEGORIES });
  }

  const route = parseRoute();
  state.pendingRoute = route;
  if (!status.exists) {
    showSetup();
    if (route.import) {
      if (location.search) {
        history.replaceState(null, '', location.pathname);
      }
      state.pendingRoute = null;
      window.setTimeout(() => openImportModal(), 120);
    }
    return;
  }
  if (!status.unlocked) {
    showLock();
    return;
  }
  try {
    await loadEntries();
  } catch (error) {
    showLock(error.message);
    return;
  }
  showApp();
  await handleRoute(route);
}

function applyState(status) {
  state.status = status;
  state.settings = { ...(status.settings || {}) };
  state.meta = status.meta || state.meta;
  applyTheme(state.settings.theme || 'system');
  document.body.classList.toggle('hide-codes', Boolean(state.settings.hideCodes));
  state.viewMode = state.settings.viewMode === 'table' ? 'table' : 'cards';
  state.totp.setMode(state.settings.codeMode || 'ondemand');
}

function applyPresetStore(store) {
  state.presetStore = store || { custom: [], overrides: {}, categories: DEFAULT_CATEGORIES };
  state.categories = store?.categories || DEFAULT_CATEGORIES;
  state.presets = mergePresets(SITE_PRESETS, state.presetStore.custom, state.presetStore.overrides, state.categories);
}

function siteTagHtml({ category, text, title, extraClass = '' }) {
  const color = categoryColor(category, state.categories);
  // site-tag-custom comes last so an overridden/custom color wins over the
  // built-in color classes while keeping the semantic class for tests/styles.
  const classes = ['site-tag', `site-tag-${category}`, 'site-tag-custom', extraClass].filter(Boolean).join(' ');
  return `<span class="${classes}" style="--tag-override:${attr(color)}" title="${attr(title)}">${escapeHtml(text)}</span>`;
}

function wireStaticUi() {
  $('#brand-logo').innerHTML = icon('lock', 18);
  $('#search-icon').innerHTML = icon('search', 17);
  $('#btn-import').innerHTML = `${icon('upload', 15)}<span>导入</span>`;
  $('#btn-export').innerHTML = `${icon('download', 15)}<span>导出</span>`;
  $('#btn-settings').innerHTML = icon('settings', 18);
  $('#btn-lock').innerHTML = icon('lock', 18);
  $('#btn-new-site').innerHTML = icon('plus', 18);
}

function wireEvents() {
  $('#btn-import').addEventListener('click', () => openImportModal());
  $('#btn-export').addEventListener('click', () => openExportModal());
  $('#btn-settings').addEventListener('click', () => openSettingsModal());
  $('#btn-lock').addEventListener('click', lockNow);
  $('#btn-new-site').addEventListener('click', () => startNewEntry());

  $('#site-list').addEventListener('click', onSidebarClick);
  $('#account-list').addEventListener('click', onAccountClick);
  $('#content-head').addEventListener('click', onContentClick);
  $('#editor-panel').addEventListener('click', onEditorClick);
  $('#editor-panel').addEventListener('input', onEditorInput);
  $('#editor-panel').addEventListener('change', onEditorChange);
  $('#editor-panel').addEventListener('submit', onEditorSubmit);

  $('#global-search').addEventListener('input', (event) => {
    state.query = event.target.value;
    renderSidebar();
    renderAccounts();
    wireTotp();
  });

  document.addEventListener('keydown', onGlobalKeydown);
  document.addEventListener('pointerdown', pingActivity, { passive: true });
  document.addEventListener('keydown', pingActivity);

  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => {
    applyTheme(state.settings.theme || 'system');
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'event/locked') {
      state.entries = [];
      state.draft = null;
      state.dirty = false;
      state.selectedId = null;
      state.totp.stop();
      showLock('超过自动锁定时间，请重新解锁');
    }
  });
}

function pingActivity() {
  if (Date.now() - lastActivityPing < 20000) {
    return;
  }
  lastActivityPing = Date.now();
  send('vault.touch').catch(() => {});
}

function parseRoute() {
  const params = new URLSearchParams(location.search);
  return {
    import: params.get('import') === '1',
    newEntry: params.get('new') === '1',
    edit: params.get('edit') || '',
  };
}

async function handleRoute(route) {
  if (!route) {
    return;
  }
  state.pendingRoute = null;
  if (location.search) {
    history.replaceState(null, '', location.pathname);
  }
  if (route.import) {
    window.setTimeout(() => openImportModal(), 120);
    return;
  }
  if (route.edit) {
    const entry = findEntry(route.edit);
    if (entry) {
      await openDraft(entry);
    }
    return;
  }
  if (route.newEntry) {
    await startNewEntry();
  }
}

/* ------------------------------------------------------------------ */
/* gate screens                                                        */
/* ------------------------------------------------------------------ */

function showGate(html) {
  state.totp.stop();
  const gate = $('#gate');
  $('#app').hidden = true;
  gate.hidden = false;
  gate.innerHTML = `<div class="gate-card">${html}</div>`;
  window.scrollTo(0, 0);
}

function showApp() {
  $('#gate').hidden = true;
  $('#gate').innerHTML = '';
  $('#app').hidden = false;
  renderAll();
}

function showFatal(message) {
  showGate(`<div class="gate-logo">${icon('alert', 28)}</div>
    <h1>加载失败</h1>
    <p class="muted">${escapeHtml(message)}</p>
    <button class="btn primary block" id="gate-retry">重试</button>`);
  $('#gate-retry')?.addEventListener('click', () => bootstrap());
}

function showSetup() {
  showGate(`
    <div class="gate-logo">${icon('shield', 30)}</div>
    <h1>创建你的钥匣</h1>
    <p class="muted">所有账号密码和 2FA 验证码都保存在一个本地加密的 KDBX 数据库中。</p>
    <form id="setup-form" class="stack">
      <label class="field"><span>保险库名称</span><input name="name" value="我的钥匣" maxlength="60"></label>
      <label class="field"><span>主密码</span><input name="password" type="password" placeholder="输入主密码" autocomplete="new-password"></label>
      <label class="field"><span>确认主密码</span><input name="confirm" type="password" placeholder="再输入一次" autocomplete="new-password"></label>
      <p class="form-error" data-error hidden></p>
      <button class="btn primary block" type="submit">创建保险库</button>
    </form>
    <div class="gate-links">
      <button class="link" id="gate-import">已有 KDBX / CSV？导入</button>
    </div>
    <p class="hint">${icon('info', 13)} 主密码无法找回，请务必牢记。</p>
  `);

  $('#gate-import').addEventListener('click', () => openImportModal());
  $('#setup-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const password = String(data.get('password') || '');
    const confirm = String(data.get('confirm') || '');
    const errorEl = form.querySelector('[data-error]');
    errorEl.hidden = true;
    if (!password.length) {
      errorEl.textContent = '主密码不能为空';
      errorEl.hidden = false;
      return;
    }
    if (password !== confirm) {
      errorEl.textContent = '两次输入的主密码不一致';
      errorEl.hidden = false;
      return;
    }
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    button.textContent = '正在创建…';
    try {
      await send('vault.create', { password, name: String(data.get('name') || '').trim() || '我的钥匣' });
      applyState(await send('vault.status'));
      await loadEntries();
      state.pendingRoute = null;
      if (location.search) {
        history.replaceState(null, '', location.pathname);
      }
      showApp();
      toast('保险库已创建', 'success');
    } catch (error) {
      errorEl.textContent = error.message;
      errorEl.hidden = false;
      button.disabled = false;
      button.textContent = '创建保险库';
    }
  });
  window.setTimeout(() => $('#setup-form input[name="password"]')?.focus(), 30);
}

function showLock(message = '') {
  showGate(`
    <div class="gate-logo">${icon('lock', 28)}</div>
    <h1>保险库已锁定</h1>
    <p class="muted">${escapeHtml(message || state.meta?.name || '输入主密码继续')}</p>
    <form id="lock-form" class="stack">
      <label class="field"><span>主密码</span><input name="password" type="password" autocomplete="current-password" placeholder="输入主密码" required></label>
      <p class="form-error" data-error hidden></p>
      <button class="btn primary block" type="submit">解锁</button>
    </form>
    <div class="gate-links"><button class="link" id="gate-import-lock">导入 / 恢复数据库</button></div>
    <p class="hint">${icon('clock', 13)} ${autoLockLabel(state.settings.autoLockMinutes)}无操作后自动锁定</p>
  `);

  $('#gate-import-lock').addEventListener('click', () => openImportModal());
  const form = $('#lock-form');
  window.setTimeout(() => form.querySelector('input[name="password"]')?.focus(), 30);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const errorEl = form.querySelector('[data-error]');
    const button = form.querySelector('button[type="submit"]');
    errorEl.hidden = true;
    button.disabled = true;
    button.textContent = '正在解锁…';
    try {
      await send('vault.unlock', { password: String(new FormData(form).get('password') || '') });
      applyState(await send('vault.status'));
      await loadEntries();
      showApp();
      await handleRoute(state.pendingRoute);
    } catch (error) {
      errorEl.textContent = error.message;
      errorEl.hidden = false;
      button.disabled = false;
      button.textContent = '解锁';
      form.classList.remove('shake');
      void form.offsetWidth;
      form.classList.add('shake');
    }
  });
}

async function lockNow() {
  try {
    await send('vault.lock');
  } catch {
    // The UI still hides everything locally.
  }
  state.entries = [];
  state.draft = null;
  state.dirty = false;
  state.selectedId = null;
  state.totp.stop();
  showLock();
}

/* ------------------------------------------------------------------ */
/* data                                                                */
/* ------------------------------------------------------------------ */

async function loadEntries() {
  const response = await send('entries.list');
  state.entries = response.entries || [];
  state.meta = response.meta || state.meta;
  if (response.settings) {
    state.settings = { ...state.settings, ...response.settings };
    applyTheme(state.settings.theme || 'system');
    document.body.classList.toggle('hide-codes', Boolean(state.settings.hideCodes));
    state.totp.setMode(state.settings.codeMode || 'ondemand');
  }
}

function findEntry(id) {
  return state.entries.find((entry) => entry.id === id) || null;
}

function siteGroups() {
  const map = new Map();
  for (const entry of state.entries) {
    const site = entry.site || UNCATEGORIZED;
    if (!map.has(site)) {
      map.set(site, []);
    }
    map.get(site).push(entry);
  }
  return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], 'zh-CN'));
}

function matchesQuery(entry) {
  if (!state.query.trim()) {
    return true;
  }
  const needle = state.query.trim().toLowerCase();
  return [entry.title, entry.username, entry.site, entry.url, entry.notes, entry.email, entry.phone]
    .filter(Boolean)
    .some((value) => String(value).toLowerCase().includes(needle));
}

function visibleEntries() {
  let list = state.entries.slice();
  if (state.selectedSite) {
    list = list.filter((entry) => (entry.site || UNCATEGORIZED) === state.selectedSite);
  }
  list = list.filter(matchesQuery);
  return list.sort((a, b) => {
    const bySite = (a.site || UNCATEGORIZED).localeCompare(b.site || UNCATEGORIZED, 'zh-CN');
    if (bySite !== 0) {
      return bySite;
    }
    return (a.username || a.title || '').localeCompare(b.username || b.title || '', 'zh-CN');
  });
}

/* ------------------------------------------------------------------ */
/* rendering                                                           */
/* ------------------------------------------------------------------ */

function renderAll() {
  renderSidebar();
  renderContentHead();
  renderAccounts();
  renderEditor();
  renderStats();
  wireTotp();
}

function renderSidebar() {
  const list = $('#site-list');
  if (!list) {
    return;
  }
  const groups = siteGroups();
  const filtered = state.query.trim()
    ? groups
        .map(([site, entries]) => [site, entries.filter(matchesQuery)])
        .filter(([, entries]) => entries.length > 0)
    : groups;
  const total = state.query.trim() ? state.entries.filter(matchesQuery).length : state.entries.length;

  list.innerHTML = `
    <button class="site-item ${state.selectedSite ? '' : 'active'}" data-site="">
      <span class="site-symbol">${icon('grid', 15)}</span>
      <span class="site-label">全部账号</span>
      <span class="site-badge">${total}</span>
    </button>
    ${filtered
      .map(
        ([site, entries]) => {
          const first = entries[0];
          const preset = first ? matchPresetForUrl(first.url || first.site, state.presets) : null;
          return `<button class="site-item ${state.selectedSite === site ? 'active' : ''}" data-site="${attr(site)}" title="${attr(site)}">
            ${avatarHtml({ site, url: first?.url, logo: first?.icon || preset?.logo || preset?.logoPath || '', allowFavicon: !preset || preset.custom === true, size: 24 })}
            <span class="site-label">${escapeHtml(site)}</span>
            <span class="site-badge">${entries.length}</span>
          </button>`;
        }
      )
      .join('')}
    ${filtered.length === 0 && state.query.trim() ? '<div class="sidebar-empty">没有匹配的站点</div>' : ''}
  `;
  bindAvatars(list);
}

function renderContentHead() {
  const head = $('#content-head');
  if (!head) {
    return;
  }
  const sites = siteGroups();
  const entries = visibleEntries();
  if (state.selectedSite) {
    const first = entries[0];
    const url = first?.url || `https://${state.selectedSite}`;
    const preset = first ? matchPresetForUrl(first.url || first.site, state.presets) : null;
    head.innerHTML = `
      <div class="content-title">
        ${avatarHtml({ site: state.selectedSite, url, logo: first?.icon || preset?.logo || preset?.logoPath || '', allowFavicon: !preset || preset.custom === true, size: 36 })}
        <div>
          <h1>${escapeHtml(state.selectedSite)}</h1>
          <p>${entries.length} 个账号</p>
        </div>
      </div>
      <div class="content-actions">
        ${viewSwitchHtml()}
        <button class="btn primary" data-act="new-entry">${icon('plus', 15)} 添加账号</button>
      </div>`;
    bindAvatars(head);
  } else {
    head.innerHTML = `
      <div class="content-title">
        <span class="content-symbol">${icon('grid', 20)}</span>
        <div>
          <h1>全部账号</h1>
          <p>${state.entries.length} 个账号 · ${sites.length} 个站点</p>
        </div>
      </div>
      <div class="content-actions">
        ${viewSwitchHtml()}
        <button class="btn primary" data-act="new-entry">${icon('plus', 15)} 新建账号</button>
      </div>`;
    bindAvatars(head);
  }
}

function accountCard(entry, index) {
  const selected = state.selectedId === entry.id ? ' selected' : '';
  const hasOtp = Boolean(entry.otp?.settings);
  const site = entry.site || UNCATEGORIZED;
  const username = entry.username || entry.title || '无用户名';
  const label = entry.title && entry.title !== site && entry.title !== username ? entry.title : '';
  const preset = matchPresetForUrl(entry.url || entry.site, state.presets);
  const category = entry.category || preset?.category || 'other';
  const tagText = label || preset?.name || (entry.category ? categoryLabel(category, state.categories) : '');
  const tagTitle = [label, categoryLabel(category, state.categories)].filter(Boolean).join(' · ');
  const recoveryCount = (entry.recovery || '')
    .split(String.fromCharCode(10))
    .filter((line) => line.trim()).length;
  const hasContact = Boolean(entry.email || entry.phone || recoveryCount);

  return `<article class="account-card${selected}" data-entry-card="${attr(entry.id)}" tabindex="0">
    <span class="card-index" aria-hidden="true">${String(index).padStart(2, '0')}</span>
    <div class="account-top">
      ${avatarHtml({ site: entry.site, url: entry.url, logo: entry.icon || preset?.logo || preset?.logoPath || '', allowFavicon: !preset || preset.custom === true, size: 34 })}
      <div class="account-meta">
        <div class="account-username" title="${attr(username)}">${escapeHtml(username)}</div>
        <div class="account-sub">
          <span class="account-site">${escapeHtml(site)}</span>
          ${
            tagText
              ? `<span class="sub-dot">·</span>${siteTagHtml({ category, text: tagText, title: tagTitle })}`
              : ''
          }
        </div>
      </div>
      <div class="account-actions">
        <button class="icon-btn" data-act="copy-user" title="复制用户名">${icon('user', 15)}</button>
        <button class="icon-btn" data-act="copy-pass" title="复制密码">${icon('key', 15)}</button>
        <button class="icon-btn" data-act="edit" title="编辑">${icon('edit', 15)}</button>
      </div>
    </div>
    ${
      hasContact
        ? `<div class="account-contact">
            ${entry.email ? `<button type="button" class="contact-item" data-act="copy-email" title="复制关联邮箱：${attr(entry.email)}">${icon('mail', 12)}<span>${escapeHtml(entry.email)}</span></button>` : ''}
            ${entry.phone ? `<button type="button" class="contact-item" data-act="copy-phone" title="复制关联手机号：${attr(entry.phone)}">${icon('phone', 12)}<span>${escapeHtml(entry.phone)}</span></button>` : ''}
            ${recoveryCount ? `<span class="contact-item recovery" title="${recoveryCount} 条恢复编码，在编辑器中查看">${icon('lifeBuoy', 12)}<span>恢复码 ${recoveryCount}</span></span>` : ''}
          </div>`
        : ''
    }
    ${
      hasOtp
        ? `<button type="button" class="account-otp" data-act="copy-code" title="点击查看验证码">
            <span class="otp-code placeholder" data-code-ref="${attr(entry.id)}">点击查看验证码</span>
            <span class="otp-sec" data-seconds>查看</span>
            <i class="otp-bar" data-bar-ref="${attr(entry.id)}"></i>
          </button>`
        : `<div class="account-no-otp">${icon('shield', 13)} 未设置 2FA · 仅账号密码</div>`
    }
  </article>`;
}

function viewSwitchHtml() {
  return `<div class="view-switch" role="group" aria-label="显示方式">
    <button type="button" class="view-btn ${state.viewMode === 'cards' ? 'active' : ''}" data-act="view-cards" title="卡片视图">${icon('grid', 15)}</button>
    <button type="button" class="view-btn ${state.viewMode === 'table' ? 'active' : ''}" data-act="view-table" title="表格视图">${icon('table', 15)}</button>
  </div>`;
}

function tableSortValue(entry, key) {
  if (key === 'updatedAt') {
    return entry.updatedAt || '';
  }
  return entry[key] || '';
}

function tableEntries(entries) {
  const { key, dir } = state.tableSort;
  return entries.slice().sort((a, b) => {
    const cmp = String(tableSortValue(a, key)).localeCompare(String(tableSortValue(b, key)), 'zh-CN', {
      numeric: true,
    });
    if (cmp !== 0) {
      return cmp * dir;
    }
    return (a.username || a.title || '').localeCompare(b.username || b.title || '', 'zh-CN');
  });
}

function tableSortHeader(label, key, className) {
  const active = state.tableSort.key === key;
  const arrow = active ? `<span class="sort-arrow">${state.tableSort.dir > 0 ? '↑' : '↓'}</span>` : '';
  return `<th class="${className}"><button type="button" class="table-sort${active ? ' active' : ''}" data-table-sort="${key}" title="按${label}排序">${label}${arrow}</button></th>`;
}

function tableRow(entry, index) {
  const selected = state.selectedId === entry.id ? ' selected' : '';
  const site = entry.site || UNCATEGORIZED;
  const username = entry.username || '';
  const label = entry.title && entry.title !== site && entry.title !== username ? entry.title : '';
  const preset = matchPresetForUrl(entry.url || entry.site, state.presets);
  const category = entry.category || preset?.category || 'other';
  const tagText = label || preset?.name || (entry.category ? categoryLabel(category, state.categories) : '');
  const tagTitle = [label, categoryLabel(category, state.categories)].filter(Boolean).join(' · ');
  const recoveryCount = (entry.recovery || '')
    .split(String.fromCharCode(10))
    .filter((line) => line.trim()).length;
  const otp = entry.otp?.settings;

  return `<tr class="account-row${selected}" data-entry-card="${attr(entry.id)}" tabindex="0">
    <td class="col-index">${String(index).padStart(2, '0')}</td>
    <td class="col-title"><span class="cell-ellipsis" title="${attr(entry.title || '')}">${escapeHtml(entry.title || '—')}</span></td>
    <td class="col-user"><div class="table-user">
      ${avatarHtml({ site, url: entry.url, logo: entry.icon || preset?.logo || preset?.logoPath || '', allowFavicon: !preset || preset.custom === true, size: 20 })}
      ${
        username
          ? `<button type="button" class="table-link cell-ellipsis" data-act="copy-user" title="复制用户名：${attr(username)}">${escapeHtml(username)}</button>`
          : '<span class="cell-empty">—</span>'
      }
    </div></td>
    <td class="col-site"><span class="cell-ellipsis">${escapeHtml(site)}</span></td>
    <td class="col-type">${
      tagText
        ? `${siteTagHtml({ category, text: tagText, title: tagTitle })}`
        : '<span class="cell-empty">—</span>'
    }</td>
    <td class="col-pass">${
      entry.password
        ? `<button type="button" class="table-dots" data-act="copy-pass" title="点击复制密码">••••••••</button>`
        : '<span class="cell-empty">—</span>'
    }</td>
    <td class="col-2fa">${
      otp
        ? `<span class="table-otp-on" title="${otp.digits} 位 · ${otp.step} 秒 · ${otp.algorithm}"><i></i>${otp.digits} 位 / ${otp.step}s</span>`
        : '<span class="cell-empty">未设置</span>'
    }</td>
    <td class="col-email">${
      entry.email
        ? `<button type="button" class="table-link cell-ellipsis" data-act="copy-email" title="复制关联邮箱：${attr(entry.email)}">${escapeHtml(entry.email)}</button>`
        : '<span class="cell-empty">—</span>'
    }</td>
    <td class="col-phone">${
      entry.phone
        ? `<button type="button" class="table-link cell-ellipsis" data-act="copy-phone" title="复制关联手机号：${attr(entry.phone)}">${escapeHtml(entry.phone)}</button>`
        : '<span class="cell-empty">—</span>'
    }</td>
    <td class="col-recovery">${
      recoveryCount ? `<span class="table-recovery">${icon('lifeBuoy', 12)} ${recoveryCount} 条</span>` : '<span class="cell-empty">—</span>'
    }</td>
    <td class="col-notes"><span class="cell-ellipsis" title="${attr(entry.notes || '')}">${escapeHtml(entry.notes || '—')}</span></td>
    <td class="col-updated">${escapeHtml(formatTime(entry.updatedAt) || '—')}</td>
    <td class="col-actions"><button class="icon-btn" data-act="edit" title="编辑">${icon('edit', 15)}</button></td>
  </tr>`;
}

function renderTableView(entries) {
  const rows = tableEntries(entries).map((entry, index) => tableRow(entry, index + 1)).join('');
  return `<div class="table-wrap">
    <table class="account-table">
      <thead>
        <tr>
          <th class="col-index">#</th>
          ${tableSortHeader('名称', 'title', 'col-title')}
          ${tableSortHeader('用户名', 'username', 'col-user')}
          ${tableSortHeader('网站', 'site', 'col-site')}
          <th class="col-type">类型</th>
          <th class="col-pass">密码</th>
          <th class="col-2fa">2FA</th>
          <th class="col-email">关联邮箱</th>
          <th class="col-phone">手机号</th>
          <th class="col-recovery">恢复码</th>
          <th class="col-notes">备注</th>
          ${tableSortHeader('更新', 'updatedAt', 'col-updated')}
          <th class="col-actions">操作</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

function renderAccounts() {
  const list = $('#account-list');
  if (!list) {
    return;
  }
  const entries = visibleEntries();
  if (state.entries.length === 0) {
    list.innerHTML = `<div class="empty">
      <div class="empty-icon">${icon('shield', 34)}</div>
      <h2>还没有账号</h2>
      <p>把常用的网站账号收进来，验证码也会一起显示。</p>
      <div class="empty-actions">
        <button class="btn primary" data-act="new-entry">${icon('plus', 15)} 新建账号</button>
        <button class="btn" data-act="import">${icon('upload', 15)} 导入数据库</button>
      </div>
    </div>`;
    return;
  }
  if (entries.length === 0) {
    list.innerHTML = `<div class="empty small">
      <div class="empty-icon">${icon('search', 28)}</div>
      <h2>没有匹配的账号</h2>
      <p>换个关键词，或新建一个账号。</p>
    </div>`;
    return;
  }
  if (state.viewMode === 'table') {
    list.innerHTML = renderTableView(entries);
    bindAvatars(list);
    return;
  }
  list.innerHTML = `<div class="cards-grid">${entries.map((entry, index) => accountCard(entry, index + 1)).join('')}</div>`;
  bindAvatars(list);
}

function renderStats() {
  const el = $('#vault-stat');
  if (!el) {
    return;
  }
  const sites = siteGroups().length;
  el.innerHTML = `
    <div class="stat-line"><strong>${state.entries.length}</strong> 个账号 · <strong>${sites}</strong> 个站点</div>
    <div class="stat-sub">KDBX 4 · 本地加密 · ${escapeHtml(formatTime(state.meta?.updatedAt) || '未保存')}</div>`;
}

function wireTotp() {
  state.totp.clear();
  const codes = new Map(
    Array.from(document.querySelectorAll('[data-code-ref]')).map((el) => [el.dataset.codeRef, el])
  );
  const bars = new Map(
    Array.from(document.querySelectorAll('[data-bar-ref]')).map((el) => [el.dataset.barRef, el])
  );

  for (const entry of state.entries) {
    if (!entry.otp?.settings) {
      continue;
    }
    const codeEl = codes.get(entry.id);
    if (!codeEl) {
      continue;
    }
    const wrap = codeEl.closest('.account-otp') || codeEl.closest('.otp-strip');
    state.totp.add(entry.id, entry.otp.settings, {
      codeEl,
      stripEl: wrap,
      secondsEl: wrap?.querySelector('[data-seconds]'),
      barEl: bars.get(entry.id),
    });
  }

  if (state.draft?.otp?.settings) {
    const codeEl = $('#otp-preview-code');
    if (codeEl) {
      state.totp.add('__editor__', state.draft.otp.settings, {
        codeEl,
        stripEl: $('#otp-preview'),
        secondsEl: $('#otp-preview-time'),
        barEl: $('#otp-preview-bar'),
      });
    }
  }
  state.totp.start();
}

/* ------------------------------------------------------------------ */
/* editor                                                              */
/* ------------------------------------------------------------------ */

function toDraft(entry) {
  return {
    id: entry.id,
    title: entry.title || '',
    username: entry.username || '',
    password: entry.password || '',
    url: entry.url || '',
    notes: entry.notes || '',
    email: entry.email || '',
    phone: entry.phone || '',
    recovery: entry.recovery || '',
    category: entry.category || '',
    icon: entry.icon || '',
    groupPath: entry.groupPath || [],
    site: entry.site || '',
    otp: entry.otp?.settings
      ? {
          raw: entry.otp.raw || null,
          settings: {
            ...entry.otp.settings,
            encoder:
              entry.otp.settings.encoder?.shortName === 'S'
                ? getEncoderByName('steam')
                : getEncoderByName(''),
          },
        }
      : null,
    otpInvalid: false,
  };
}

function blankDraft(site = null) {
  return {
    id: null,
    title: '',
    username: '',
    password: '',
    url: site ? `https://${site}` : '',
    notes: '',
    email: '',
    phone: '',
    recovery: '',
    category: '',
    icon: '',
    groupPath: [],
    site: site || '',
    otp: null,
    otpInvalid: false,
  };
}

async function openDraft(entry = null, site = null, prefill = null) {
  if (state.dirty) {
    const proceed = await confirmDialog({
      title: '放弃未保存的修改？',
      message: '当前编辑内容还没有保存。',
      confirmLabel: '放弃修改',
      danger: true,
    });
    if (!proceed) {
      return;
    }
  }
  state.dirty = false;
  state.secretRevealed = false;
  state.draft = entry ? toDraft(entry) : { ...blankDraft(site), ...(prefill || {}) };
  if (!entry && !state.draft.site && state.draft.url) {
    state.draft.site = siteKeyOf(state.draft.url);
  }
  state.selectedId = entry?.id || null;
  // Keep the "all accounts" view when the user opened an entry from there.
  if (state.selectedSite && entry?.site) {
    state.selectedSite = entry.site;
  } else if (!entry && site) {
    state.selectedSite = site;
  }
  renderSidebar();
  renderContentHead();
  renderAccounts();
  renderEditor();
  wireTotp();
  if (!entry) {
    $('#f-title')?.focus();
  }
}

function openPresetFlow(onSelect) {
  openPresetPicker({
    presets: state.presets,
    onSelect,
    categories: state.categories,
    onManage: () => openPresetManagerFlow(onSelect),
  });
}

function openPresetManagerFlow(onSelect) {
  openPresetManager({
    store: state.presetStore,
    onChanged: (store) => {
      applyPresetStore(store);
      renderAccounts();
      renderEditor();
      wireTotp();
    },
    onClose: () => openPresetFlow(onSelect),
  });
}

async function startNewEntry(site = state.selectedSite) {
  if (site) {
    await openDraft(null, site);
    return;
  }
  openPresetFlow(async (preset) => {
    if (preset === undefined) {
      return;
    }
    await openDraft(null, null, {
      title: preset.name,
      url: preset.url,
      site: siteKeyOf(preset.url),
    });
  });
}

async function closeDraft(force = false) {
  if (!force && state.dirty) {
    const proceed = await confirmDialog({
      title: '放弃未保存的修改？',
      message: '关闭后当前修改会丢失。',
      confirmLabel: '放弃修改',
      danger: true,
    });
    if (!proceed) {
      return;
    }
  }
  state.draft = null;
  state.selectedId = null;
  state.dirty = false;
  renderAccounts();
  renderEditor();
  wireTotp();
}

function normalizedSecretKey(key) {
  return stripBase32Padding(sanitizeBase32(key)).toUpperCase();
}

function maskSecret(key) {
  if (!key) {
    return '';
  }
  if (key.length <= 6) {
    return '•'.repeat(key.length);
  }
  return `${key.slice(0, 4)}${'•'.repeat(Math.min(16, key.length - 6))}${key.slice(-2)}`;
}

function updateSecretRow(settings) {
  const row = $('#otp-secret-row');
  const value = $('#otp-secret-value');
  if (!row || !value) {
    return;
  }
  const key = settings?.key ? normalizedSecretKey(settings.key) : '';
  if (!key) {
    row.hidden = true;
    value.textContent = '';
    return;
  }
  row.hidden = false;
  value.textContent = state.secretRevealed ? key : maskSecret(key);
}

function renderEditor() {
  const panel = $('#editor-panel');
  if (!panel) {
    return;
  }
  document.querySelector('.workspace')?.classList.toggle('table-mode', state.viewMode === 'table');
  panel.classList.toggle('open', Boolean(state.draft));
  const draft = state.draft;
  if (!draft) {
    panel.innerHTML = `<div class="editor-empty">
      <div class="editor-empty-icon">${icon('key', 30)}</div>
      <h2>选择一个账号</h2>
      <p>从列表中点开账号进行编辑，或新建一个网站账号。</p>
      <button class="btn primary" data-editor="new">${icon('plus', 15)} 新建账号</button>
    </div>`;
    return;
  }

  const draftPreset = matchPresetForUrl(draft.url || draft.site, state.presets);
  const draftLogo = draft.icon || draftPreset?.logo || draftPreset?.logoPath || '';
  const draftAllowFavicon = !draftPreset || draftPreset.custom === true;
  const settings = draft.otp?.settings || null;
  const otpValue = draft.otp ? draft.otp.raw || draft.otp.settings.key || '' : '';
  const secretKey = settings ? normalizedSecretKey(settings.key) : '';
  const secretDisplay = state.secretRevealed ? secretKey : maskSecret(secretKey);

  panel.innerHTML = `<form id="entry-form" class="entry-form" autocomplete="off" novalidate>
    <header class="editor-head">
      <div class="editor-title">
        <h2>${draft.id ? '编辑账号' : '新建账号'}</h2>
        <p id="editor-subtitle">${escapeHtml(draft.site || '填写网址后自动归入站点')}${
          draft.groupPath?.length ? ` · ${escapeHtml(draft.groupPath.join('/'))}` : ''
        }</p>
      </div>
      <div class="editor-head-actions">
        ${draft.id ? '' : `<button type="button" class="link preset-link" data-editor="preset">${icon('globe', 14)} 常用网站</button>`}
        <button type="button" class="icon-btn" data-editor="close" title="关闭">${icon('x', 18)}</button>
      </div>
    </header>

    <div class="editor-scroll">
      <label class="field">
        <span>名称</span>
        <input id="f-title" value="${attr(draft.title)}" placeholder="例如 GitHub 工作账号" maxlength="120">
      </label>

      <div class="logo-editor">
        <span class="logo-preview">${avatarHtml({ site: draft.site, url: draft.url, logo: draftLogo, allowFavicon: draftAllowFavicon, size: 40 })}</span>
        <div class="logo-editor-copy">
          <strong>图标</strong>
          <span>默认使用网站 favicon，也可以上传自己的图片</span>
        </div>
        <button type="button" class="btn small" data-editor="pick-logo">上传图片</button>
        <button type="button" class="btn ghost small" data-editor="clear-logo" ${draft.icon ? '' : 'disabled'}>恢复默认</button>
        <input type="file" id="f-logo-file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
      </div>

      <label class="field">
        <span>用户名</span>
        <div class="input-group one-button">
          <input id="f-username" value="${attr(draft.username)}" placeholder="邮箱 / 用户名" autocomplete="off" spellcheck="false">
          <button type="button" class="icon-btn in-field" data-editor="copy-username" title="复制用户名">${icon('copy', 15)}</button>
        </div>
      </label>

      <label class="field">
        <span>密码</span>
        <div class="input-group">
          <input id="f-password" type="password" value="${attr(draft.password)}" placeholder="账号密码" autocomplete="new-password" spellcheck="false">
          <button type="button" class="icon-btn in-field" data-editor="toggle-password" title="显示密码">${icon('eye', 15)}</button>
          <button type="button" class="icon-btn in-field" data-editor="generate" title="生成随机密码">${icon('refresh', 15)}</button>
          <button type="button" class="icon-btn in-field" data-editor="copy-password" title="复制密码">${icon('copy', 15)}</button>
        </div>
        <div class="strength" data-level="none"><i id="strength-bar"></i><span id="strength-label">—</span></div>
      </label>

      <label class="field">
        <span>网址</span>
        <input id="f-url" value="${attr(draft.url)}" placeholder="https://example.com" spellcheck="false">
      </label>

      <label class="field">
        <span>类别</span>
        <select id="f-category">
          <option value="">自动（按网站识别）</option>
          ${state.categories
            .map((item) => `<option value="${item.id}" ${draft.category === item.id ? 'selected' : ''}>${escapeHtml(item.label)}</option>`)
            .join('')}
        </select>
        <p class="field-hint">自动识别不到或想换标签颜色时，可在这里手动指定。</p>
      </label>

      <label class="field">
        <span>备注</span>
        <textarea id="f-notes" rows="2" placeholder="其他说明、安全问题等（可选）">${escapeHtml(draft.notes)}</textarea>
      </label>

      <fieldset class="contact-box">
        <legend>${icon('mail', 14)} 关联信息与恢复（可选）</legend>
        <div class="contact-grid">
          <label class="field">
            <span>关联邮箱</span>
            <div class="input-group one-button">
              <input id="f-email" type="email" value="${attr(draft.email)}" placeholder="name@example.com" autocomplete="off" spellcheck="false">
              <button type="button" class="icon-btn in-field" data-editor="copy-email" title="复制邮箱">${icon('copy', 15)}</button>
            </div>
          </label>
          <label class="field">
            <span>关联手机号</span>
            <div class="input-group one-button">
              <input id="f-phone" type="tel" value="${attr(draft.phone)}" placeholder="+86 138 0000 0000" autocomplete="off" spellcheck="false">
              <button type="button" class="icon-btn in-field" data-editor="copy-phone" title="复制手机号">${icon('copy', 15)}</button>
            </div>
          </label>
        </div>
        <label class="field">
          <span>恢复编码</span>
          <textarea id="f-recovery" rows="3" placeholder="每行一个恢复码，或粘贴整段">${escapeHtml(draft.recovery)}</textarea>
        </label>
        <div class="contact-actions">
          <button type="button" class="link" data-editor="copy-recovery">复制全部恢复编码</button>
          <span class="field-hint">恢复编码会作为受保护字段保存在 KDBX 中。</span>
        </div>
      </fieldset>

      <fieldset class="otp-box">
        <legend>${icon('shield', 14)} 两步验证（TOTP，可选）</legend>

        <div class="field otp-secret-field">
          <span>2FA 密钥（Base32）或 otpauth:// 链接</span>
          <div class="otp-row">
            <textarea id="f-otp" rows="3" placeholder="粘贴密钥，例如 JBSWY3DPEHPK3PXP" spellcheck="false" autocomplete="off">${escapeHtml(otpValue)}</textarea>
            <button type="button" class="btn small" data-editor="scan">${icon('qr', 15)} 扫码</button>
          </div>
        </div>

        <p class="field-hint ${draft.otpInvalid ? 'error' : ''}" id="otp-hint">${
          draft.otpInvalid
            ? '无法识别：请粘贴 otpauth:// 链接或 Base32 密钥'
            : settings
              ? escapeHtml(describeSettings(settings))
              : '可留空：只保存网址 + 账号 + 密码也能正常使用'
        }</p>

        <div class="otp-secret-row" id="otp-secret-row" ${settings ? '' : 'hidden'}>
          <span class="otp-secret-label">当前密钥</span>
          <code id="otp-secret-value">${escapeHtml(secretDisplay)}</code>
          <button type="button" class="icon-btn" data-editor="toggle-secret" title="显示/隐藏密钥">${icon(state.secretRevealed ? 'eyeOff' : 'eye', 15)}</button>
          <button type="button" class="icon-btn" data-editor="copy-secret" title="复制密钥">${icon('copy', 15)}</button>
        </div>

        <div class="otp-params">
          <div class="otp-params-head">
            <span>验证码参数</span>
            <span class="muted">${settings ? '位数 / 周期通常保持默认' : '填入密钥后可调整'}</span>
          </div>
          <div class="otp-grid">
            <label><span>位数 (Digits)</span><input id="f-digits" type="number" min="1" max="10" value="${settings?.digits ?? 6}" ${settings ? '' : 'disabled'}></label>
            <label><span>周期秒 (Token Period)</span><input id="f-period" type="number" min="1" max="86400" value="${settings?.step ?? 30}" ${settings ? '' : 'disabled'}></label>
            <label><span>算法 (Algorithm)</span><select id="f-algorithm" ${settings ? '' : 'disabled'}>
              ${ALGORITHMS.map((algorithm) => `<option value="${algorithm}" ${settings?.algorithm === algorithm ? 'selected' : ''}>${algorithm}</option>`).join('')}
            </select></label>
            <label class="check"><input type="checkbox" id="f-steam" ${settings?.encoder?.shortName === 'S' ? 'checked' : ''} ${settings ? '' : 'disabled'}> Steam 编码</label>
          </div>
          <p class="field-hint">Google / Microsoft 等通常是 6 位 / 30 秒；Steam 勾选编码后默认 5 位 / 30 秒。</p>
        </div>

        <div class="otp-preview" id="otp-preview" ${settings ? '' : 'hidden'}>
          <button type="button" class="otp-preview-code placeholder" id="otp-preview-code" data-editor="preview-code" title="点击计算验证码">点击计算验证码</button>
          <span class="otp-preview-sec" id="otp-preview-time">查看</span>
          <i class="otp-preview-bar" id="otp-preview-bar"></i>
        </div>

        <div class="otp-actions">
          <button type="button" class="link" data-editor="qr" ${settings ? '' : 'disabled'}>查看二维码</button>
          <button type="button" class="link" data-editor="copy-otp" ${settings ? '' : 'disabled'}>复制验证码</button>
          <button type="button" class="link danger-link" data-editor="clear-otp" ${settings ? '' : 'disabled'}>清除 2FA</button>
        </div>
      </fieldset>
    </div>

    <footer class="editor-actions">
      ${draft.id ? `<button type="button" class="btn ghost" data-editor="history">${icon('history', 15)} 历史</button>` : ''}
      ${draft.id ? `<button type="button" class="btn danger ghost" data-editor="delete">${icon('trash', 15)} 删除</button>` : ''}
      <span class="spacer"></span>
      <button type="button" class="btn ghost" data-editor="close">取消</button>
      <button type="submit" class="btn primary" id="btn-save">${icon('save', 15)} 保存</button>
    </footer>
  </form>`;

  updateStrength();
  bindAvatars(panel);
}

function updateStrength() {
  const bar = $('#strength-bar');
  const label = $('#strength-label');
  const wrap = bar?.closest('.strength');
  if (!bar || !label || !wrap) {
    return;
  }
  const password = state.draft?.password || '';
  const strength = passwordStrength(password);
  bar.style.width = password ? `${strength.percent}%` : '0%';
  const level =
    strength.bits >= 100 ? 'best' : strength.bits >= 75 ? 'strong' : strength.bits >= 50 ? 'ok' : 'weak';
  wrap.dataset.level = password ? level : 'none';
  label.textContent = password ? `${strength.label} · ${strength.bits} bit` : '—';
}

function syncAdvanced(settings) {
  const digits = $('#f-digits');
  const period = $('#f-period');
  const algorithm = $('#f-algorithm');
  const steam = $('#f-steam');
  if (!digits || !period || !algorithm || !steam) {
    return;
  }
  digits.value = String(settings.digits);
  period.value = String(settings.step);
  algorithm.value = settings.algorithm;
  steam.checked = settings.encoder?.shortName === 'S';
  for (const el of [digits, period, algorithm, steam]) {
    el.disabled = false;
  }
}

function setAdvancedEnabled(enabled) {
  for (const id of ['#f-digits', '#f-period', '#f-algorithm', '#f-steam']) {
    const el = $(id);
    if (el) {
      el.disabled = !enabled;
    }
  }
  for (const action of ['qr', 'copy-otp', 'clear-otp']) {
    const el = $(`[data-editor="${action}"]`);
    if (el) {
      el.disabled = !enabled;
    }
  }
}

function applyOtpText(text) {
  const draft = state.draft;
  const hint = $('#otp-hint');
  const preview = $('#otp-preview');
  if (!draft || !hint) {
    return;
  }
  const value = String(text || '').trim();
  if (!value) {
    draft.otp = null;
    draft.otpInvalid = false;
    state.secretRevealed = false;
    hint.textContent = '可留空：只保存网址 + 账号 + 密码也能正常使用';
    hint.classList.remove('error');
    if (preview) {
      preview.hidden = true;
    }
    setAdvancedEnabled(false);
    updateSecretRow(null);
    wireTotp();
    return;
  }
  const settings = parseSettings(value, value);
  if (!settings) {
    draft.otp = null;
    draft.otpInvalid = true;
    state.secretRevealed = false;
    hint.textContent = '无法识别：请粘贴 otpauth:// 链接或 Base32 密钥';
    hint.classList.add('error');
    if (preview) {
      preview.hidden = true;
    }
    setAdvancedEnabled(false);
    updateSecretRow(null);
    wireTotp();
    return;
  }
  draft.otp = { raw: isOtpAuthUri(value) ? value : null, settings };
  draft.otpInvalid = false;
  state.secretRevealed = false;
  hint.textContent = describeSettings(settings);
  hint.classList.remove('error');
  if (preview) {
    preview.hidden = false;
  }
  syncAdvanced(settings);
  updateSecretRow(settings);
  wireTotp();
}

function applyAdvanced() {
  const draft = state.draft;
  if (!draft?.otp?.settings) {
    return;
  }
  let digits = Math.min(10, Math.max(1, Number.parseInt($('#f-digits').value, 10) || 6));
  const step = Math.min(86400, Math.max(1, Number.parseInt($('#f-period').value, 10) || 30));
  const algorithm = $('#f-algorithm').value;
  const steam = $('#f-steam').checked;
  const wasSteam = draft.otp.settings.encoder?.shortName === 'S';
  if (steam && !wasSteam && digits === 6) {
    digits = 5;
  } else if (!steam && wasSteam && digits === 5) {
    digits = 6;
  }
  const digitsInput = $('#f-digits');
  if (digitsInput) {
    digitsInput.value = String(digits);
  }
  draft.otp.settings = {
    ...draft.otp.settings,
    digits,
    step,
    algorithm,
    encoder: getEncoderByName(steam ? 'steam' : ''),
  };
  draft.otp.raw = null;
  state.dirty = true;
  const hint = $('#otp-hint');
  if (hint) {
    hint.textContent = describeSettings(draft.otp.settings);
  }
  wireTotp();
}

async function onEditorSubmit(event) {
  event.preventDefault();
  await saveDraft();
}

async function saveDraft() {
  const draft = state.draft;
  if (!draft) {
    return;
  }
  if (draft.otpInvalid) {
    toast('2FA 密钥无法识别，请修正或清空', 'warn');
    $('#f-otp')?.focus();
    return;
  }
  const title = draft.title.trim();
  const url = normalizeUrlInput(draft.url);
  if (!title && !url) {
    toast('请至少填写名称或网址', 'warn');
    $('#f-title')?.focus();
    return;
  }

  const button = $('#btn-save');
  if (button) {
    button.disabled = true;
    button.innerHTML = spinner('保存中…');
  }
  try {
    const response = await send('entries.save', {
      entry: {
        id: draft.id || null,
        title: title || siteKeyOf(url) || '未命名',
        username: draft.username,
        password: draft.password,
        url,
        notes: draft.notes,
        email: draft.email,
        phone: draft.phone,
        recovery: draft.recovery,
        category: draft.category,
        icon: draft.icon,
        otp: draft.otp ? { raw: draft.otp.raw, settings: draft.otp.settings } : null,
      },
    });
    await loadEntries();
    state.selectedId = response.entry.id;
    const savedSite = response.entry.site || null;
    // Stay in the "all accounts" view when that is where the user started.
    if (state.selectedSite && savedSite && state.selectedSite !== savedSite) {
      state.selectedSite = savedSite;
    }
    state.dirty = false;
    // The editor closes after saving so the account list is front and center again.
    state.draft = null;
    state.selectedId = response.entry.id;
    renderAll();
    toast(`已保存：${response.entry.title || response.entry.site || '账号'}`, 'success', 4000);
  } catch (error) {
    toast(error.message, 'error');
    if (button) {
      button.disabled = false;
      button.innerHTML = `${icon('save', 15)} 保存`;
    }
  }
}

async function deleteDraft() {
  const draft = state.draft;
  if (!draft?.id) {
    return;
  }
  const proceed = await confirmDialog({
    title: '删除这个账号？',
    message: `“${draft.title || draft.site || '未命名'}”会被移到 KDBX 回收站。`,
    confirmLabel: '删除',
    danger: true,
  });
  if (!proceed) {
    return;
  }
  try {
    await send('entries.delete', { id: draft.id });
    state.draft = null;
    state.selectedId = null;
    state.dirty = false;
    await loadEntries();
    renderAll();
    toast('已删除', 'success');
  } catch (error) {
    toast(error.message, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* editor events                                                       */
/* ------------------------------------------------------------------ */

function onEditorInput(event) {
  const draft = state.draft;
  if (!draft) {
    return;
  }
  const id = event.target.id;
  if (id === 'f-title') {
    draft.title = event.target.value;
  } else if (id === 'f-username') {
    draft.username = event.target.value;
  } else if (id === 'f-password') {
    draft.password = event.target.value;
    updateStrength();
  } else if (id === 'f-url') {
    draft.url = event.target.value;
  } else if (id === 'f-notes') {
    draft.notes = event.target.value;
  } else if (id === 'f-email') {
    draft.email = event.target.value;
  } else if (id === 'f-phone') {
    draft.phone = event.target.value;
  } else if (id === 'f-recovery') {
    draft.recovery = event.target.value;
  } else if (id === 'f-category') {
    draft.category = event.target.value;
  } else if (id === 'f-otp') {
    applyOtpText(event.target.value);
  } else {
    return;
  }
  state.dirty = true;
}

async function onEditorChange(event) {
  const id = event.target.id;
  if (id === 'f-logo-file') {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !state.draft) {
      return;
    }
    if (!file.type.startsWith('image/')) {
      toast('请选择图片文件', 'warn');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      toast('图片太大，请选择 4MB 以内的图片', 'warn');
      return;
    }
    try {
      state.draft.icon = await resizeImageFile(file, 96);
      state.dirty = true;
      renderEditor();
      toast('账号图标已更新', 'success');
    } catch (error) {
      toast(error.message || '图片处理失败', 'error');
    }
    return;
  }
  if (id === 'f-digits' || id === 'f-period' || id === 'f-algorithm' || id === 'f-steam') {
    applyAdvanced();
    return;
  }
  if (id === 'f-url') {
    const normalized = normalizeUrlInput(event.target.value);
    event.target.value = normalized;
    if (state.draft) {
      state.draft.url = normalized;
      const site = siteKeyOf(normalized) || state.draft.site;
      state.draft.site = site;
      const subtitle = $('#editor-subtitle');
      if (subtitle) {
        subtitle.textContent = site || '填写网址后自动归入站点';
      }
      state.dirty = true;
      if (!state.draft.icon) {
        const preview = document.querySelector('.logo-editor .logo-preview');
        if (preview) {
          const nextPreset = matchPresetForUrl(normalized || site, state.presets);
          preview.innerHTML = avatarHtml({
            site,
            url: normalized,
            logo: nextPreset?.logo || nextPreset?.logoPath || '',
            allowFavicon: !nextPreset || nextPreset.custom === true,
            size: 40,
          });
          bindAvatars(preview);
        }
      }
    }
  }
}

async function onEditorClick(event) {
  const target = event.target.closest('[data-editor]');
  if (!target) {
    return;
  }
  const action = target.dataset.editor;
  const draft = state.draft;
  const clearAfter = state.settings.clipboardClearSeconds ?? 20;

  if (action === 'new') {
    await startNewEntry();
    return;
  }
  if (!draft) {
    return;
  }

  switch (action) {
    case 'close':
      await closeDraft();
      break;
    case 'copy-username':
      await copyText(draft.username, { label: '用户名已复制', clearAfter });
      break;
    case 'copy-email':
      await copyText(draft.email, { label: '关联邮箱已复制', clearAfter });
      break;
    case 'copy-phone':
      await copyText(draft.phone, { label: '关联手机号已复制', clearAfter });
      break;
    case 'copy-recovery':
      await copyText(draft.recovery, { label: '恢复编码已复制', clearAfter });
      break;
    case 'copy-password':
      await copyText(draft.password, { label: '密码已复制', clearAfter });
      break;
    case 'toggle-password': {
      const input = $('#f-password');
      if (input) {
        input.type = input.type === 'password' ? 'text' : 'password';
        target.innerHTML = icon(input.type === 'password' ? 'eye' : 'eyeOff', 15);
      }
      break;
    }
    case 'generate': {
      const password = generatePassword({ length: 20 });
      draft.password = password;
      const input = $('#f-password');
      if (input) {
        input.value = password;
        input.type = 'text';
      }
      const toggle = $('[data-editor="toggle-password"]');
      if (toggle) {
        toggle.innerHTML = icon('eyeOff', 15);
      }
      updateStrength();
      state.dirty = true;
      toast('已生成 20 位随机密码', 'success');
      break;
    }
    case 'pick-logo':
      $('#f-logo-file')?.click();
      break;
    case 'clear-logo':
      draft.icon = '';
      state.dirty = true;
      renderEditor();
      toast('已恢复网站默认图标', 'info');
      break;
    case 'scan':
      openScanModal();
      break;
    case 'history':
      await openHistoryModal();
      break;
    case 'qr':
      openQrModal();
      break;
    case 'copy-otp': {
      if (!draft.otp?.settings) {
        return;
      }
      try {
        const code = await generateTotp(draft.otp.settings);
        await copyText(code, { label: '验证码已复制', clearAfter });
      } catch (error) {
        toast(error.message, 'error');
      }
      break;
    }
    case 'clear-otp': {
      const input = $('#f-otp');
      if (input) {
        input.value = '';
      }
      applyOtpText('');
      state.dirty = true;
      input?.focus();
      break;
    }
    case 'toggle-secret': {
      state.secretRevealed = !state.secretRevealed;
      updateSecretRow(draft.otp?.settings || null);
      target.innerHTML = icon(state.secretRevealed ? 'eyeOff' : 'eye', 15);
      break;
    }
    case 'copy-secret': {
      const key = draft.otp?.settings ? normalizedSecretKey(draft.otp.settings.key) : '';
      await copyText(key, { label: '2FA 密钥已复制，请妥善保管', clearAfter });
      break;
    }
    case 'preview-code': {
      if (!draft.otp?.settings) {
        break;
      }
      const onDemand = (state.settings.codeMode || 'ondemand') !== 'always';
      if (onDemand && !state.totp.isRevealed('__editor__')) {
        await state.totp.reveal('__editor__');
        break;
      }
      try {
        const code = state.totp.getCode('__editor__') || (await generateTotp(draft.otp.settings));
        await copyText(code, { label: '验证码已复制', clearAfter });
      } catch (error) {
        toast(error.message, 'error');
      }
      break;
    }
    case 'preset': {
      if (draft.id) {
        break;
      }
      const hasContent = Boolean(draft.title.trim() || draft.username.trim() || draft.password);
      openPresetFlow(async (preset) => {
        if (!preset) {
          return;
        }
        if (hasContent) {
          const replace = await confirmDialog({
            title: '替换当前内容？',
            message: `将用“${preset.name}”的名称和网址覆盖已填写的内容。`,
            confirmLabel: '替换',
          });
          if (!replace) {
            return;
          }
        }
        draft.title = preset.name;
        draft.url = preset.url;
        draft.site = siteKeyOf(preset.url);
        state.dirty = true;
        renderEditor();
        wireTotp();
        $('#f-username')?.focus();
      });
      break;
    }
    case 'delete':
      await deleteDraft();
      break;
    default:
      break;
  }
}

/* ------------------------------------------------------------------ */
/* list events                                                         */
/* ------------------------------------------------------------------ */

async function onSidebarClick(event) {
  const item = event.target.closest('[data-site]');
  if (!item) {
    return;
  }
  if (state.dirty) {
    const proceed = await confirmDialog({
      title: '放弃未保存的修改？',
      message: '切换站点会关闭当前编辑内容。',
      confirmLabel: '放弃修改',
      danger: true,
    });
    if (!proceed) {
      return;
    }
  }
  state.selectedSite = item.dataset.site || null;
  state.selectedId = null;
  state.draft = null;
  state.dirty = false;
  renderAll();
}

async function onAccountClick(event) {
  const sortEl = event.target.closest('[data-table-sort]');
  if (sortEl) {
    const key = sortEl.dataset.tableSort;
    state.tableSort =
      state.tableSort.key === key
        ? { key, dir: -state.tableSort.dir }
        : { key, dir: 1 };
    renderAccounts();
    return;
  }
  const actionEl = event.target.closest('[data-act]');
  const card = event.target.closest('[data-entry-card]');
  if (!card) {
    if (actionEl?.dataset.act === 'new-entry') {
      await startNewEntry();
    } else if (actionEl?.dataset.act === 'import') {
      openImportModal();
    }
    return;
  }
  const entry = findEntry(card.dataset.entryCard);
  if (!entry) {
    return;
  }
  const clearAfter = state.settings.clipboardClearSeconds ?? 20;

  if (actionEl) {
    const action = actionEl.dataset.act;
    if (action === 'copy-user') {
      await copyText(entry.username, { label: '用户名已复制', clearAfter });
    } else if (action === 'copy-pass') {
      await copyText(entry.password, { label: '密码已复制', clearAfter });
    } else if (action === 'copy-email') {
      await copyText(entry.email, { label: '关联邮箱已复制', clearAfter });
    } else if (action === 'copy-phone') {
      await copyText(entry.phone, { label: '关联手机号已复制', clearAfter });
    } else if (action === 'edit') {
      await openDraft(entry);
    } else if (action === 'copy-code' && entry.otp?.settings) {
      await revealOrCopyCode(entry, clearAfter);
    }
    return;
  }

  await openDraft(entry);
}

async function revealOrCopyCode(entry, clearAfter) {
  if (!entry.otp?.settings) {
    return;
  }
  const onDemand = (state.settings.codeMode || 'ondemand') !== 'always';
  if (onDemand && !state.totp.isRevealed(entry.id)) {
    const code = await state.totp.reveal(entry.id);
    if (code) {
      toast('已显示验证码，再点一次复制', 'info');
    }
    return;
  }
  try {
    const code = state.totp.getCode(entry.id) || (await generateTotp(entry.otp.settings));
    await copyText(code, { label: '验证码已复制', clearAfter });
  } catch (error) {
    toast(error.message, 'error');
  }
}

function onContentClick(event) {
  const target = event.target.closest('[data-act]');
  if (!target) {
    return;
  }
  if (target.dataset.act === 'new-entry') {
    startNewEntry();
  }
  if (target.dataset.act === 'import') {
    openImportModal();
  }
  if (target.dataset.act === 'view-cards' || target.dataset.act === 'view-table') {
    setViewMode(target.dataset.act === 'view-table' ? 'table' : 'cards');
  }
}

function setViewMode(mode) {
  const next = mode === 'table' ? 'table' : 'cards';
  if (state.viewMode === next) {
    return;
  }
  state.viewMode = next;
  state.settings = { ...state.settings, viewMode: next };
  // Table view is for overview: give it the full width unless there are unsaved edits.
  if (next === 'table' && !state.dirty) {
    state.draft = null;
  }
  renderContentHead();
  renderEditor();
  renderAccounts();
  wireTotp();
  document.querySelector('.content')?.scrollTo({ top: 0 });
  send('settings.update', { settings: { viewMode: next } }).catch(() => {});
}

/* ------------------------------------------------------------------ */
/* keyboard                                                            */
/* ------------------------------------------------------------------ */

function onGlobalKeydown(event) {
  const mod = event.ctrlKey || event.metaKey;
  if (event.key === 'Escape') {
    if (isModalOpen()) {
      closeModal(false);
      return;
    }
    if (state.draft) {
      closeDraft();
    }
    return;
  }
  if (mod && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    $('#global-search')?.focus();
    return;
  }
  if (mod && event.key.toLowerCase() === 's' && state.draft) {
    event.preventDefault();
    saveDraft();
    return;
  }
  if (mod && event.key.toLowerCase() === 'n') {
    event.preventDefault();
    startNewEntry();
    return;
  }
  if (mod && event.key.toLowerCase() === 'l') {
    event.preventDefault();
    lockNow();
  }
}

/* ---------------------------- import ------------------------------ */

function detectKind(filename) {
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.kdbx')) {
    return 'kdbx';
  }
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    return 'csv';
  }
  return 'unknown';
}

function formatBytes(bytes) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function openImportModal() {
  let pendingFile = null;

  openModal({
    title: '导入数据',
    size: 'md',
    body: `
      <div class="dropzone" id="dropzone" tabindex="0" role="button">
        <div class="dropzone-icon">${icon('upload', 26)}</div>
        <strong>拖入文件，或点击选择</strong>
        <span>.kdbx（KeePassXC）· .csv（KeePassXC / Chrome / Bitwarden）</span>
        <input type="file" id="import-file" accept=".kdbx,.csv,.txt" hidden>
      </div>
      <div class="file-info" id="import-file-info" hidden></div>
      <div id="import-options" hidden>
        <label class="field" id="import-password-field">
          <span>数据库主密码</span>
          <input id="import-password" type="password" autocomplete="off" placeholder="没有密码可留空">
        </label>
        <div class="mode-row" id="import-mode-row">
          <label class="radio"><input type="radio" name="import-mode" value="merge" checked><span>合并到当前保险库</span></label>
          <label class="radio"><input type="radio" name="import-mode" value="replace"><span>替换整个数据库</span></label>
        </div>
      </div>
      <p class="form-error" id="import-error" hidden></p>
      <div class="modal-note">${icon('alert', 15)} CSV 是明文格式；导入完成后建议删除原始文件。</div>
    `,
    footer: `<button class="btn ghost" data-modal-cancel>取消</button>
      <button class="btn primary" id="btn-do-import" disabled>${icon('upload', 15)} 开始导入</button>`,
    onMount: (modal) => {
      const drop = modal.querySelector('#dropzone');
      const fileInput = modal.querySelector('#import-file');
      const info = modal.querySelector('#import-file-info');
      const options = modal.querySelector('#import-options');
      const passwordField = modal.querySelector('#import-password-field');
      const modeRow = modal.querySelector('#import-mode-row');
      const errorEl = modal.querySelector('#import-error');
      const submit = modal.querySelector('#btn-do-import');

      const selectFile = (file) => {
        if (!file) {
          return;
        }
        pendingFile = file;
        const kind = detectKind(file.name);
        info.hidden = false;
        info.innerHTML = `<span class="file-name">${icon('folder', 15)} ${escapeHtml(file.name)}</span><span class="file-size">${formatBytes(file.size)}</span>`;
        options.hidden = false;
        const isKdbx = kind === 'kdbx';
        passwordField.hidden = !isKdbx;
        modeRow.hidden = !isKdbx || !state.status?.exists;
        errorEl.hidden = true;
        submit.disabled = kind === 'unknown';
        if (kind === 'unknown') {
          errorEl.textContent = '不支持的文件类型，请选择 .kdbx 或 .csv';
          errorEl.hidden = false;
        }
      };

      drop.addEventListener('click', () => fileInput.click());
      drop.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          fileInput.click();
        }
      });
      drop.addEventListener('dragover', (event) => {
        event.preventDefault();
        drop.classList.add('drag');
      });
      drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
      drop.addEventListener('drop', (event) => {
        event.preventDefault();
        drop.classList.remove('drag');
        selectFile(event.dataTransfer?.files?.[0]);
      });
      fileInput.addEventListener('change', () => selectFile(fileInput.files?.[0]));

      modal.querySelector('[data-modal-cancel]').addEventListener('click', () => closeModal(false));

      submit.addEventListener('click', async () => {
        if (!pendingFile) {
          return;
        }
        const kind = detectKind(pendingFile.name);
        submit.disabled = true;
        submit.innerHTML = spinner('导入中…');
        errorEl.hidden = true;
        try {
          let result;
          if (kind === 'kdbx') {
            const buffer = new Uint8Array(await pendingFile.arrayBuffer());
            const checkedMode = modal.querySelector('input[name="import-mode"]:checked');
            const mode = state.status?.exists ? checkedMode?.value || 'merge' : 'replace';
            result = await send('entries.importKdbx', {
              dataBase64: bytesToBase64(buffer),
              password: modal.querySelector('#import-password').value,
              mode,
            });
          } else {
            const text = await pendingFile.text();
            result = await send('entries.importCsv', { text });
          }
          closeModal(false);
          state.draft = null;
          state.selectedId = null;
          state.dirty = false;
          state.pendingRoute = null;
          if (location.search) {
            history.replaceState(null, '', location.pathname);
          }
          applyState(await send('vault.status'));
          await loadEntries();
          showApp();
          if (result.mode === 'replace') {
            toast('已替换为导入的数据库', 'success');
          } else if (result.mode === 'merge') {
            toast(`合并完成：导入 ${result.imported} 条，跳过 ${result.skipped} 条重复`, 'success');
          } else {
            toast(`导入完成：${result.imported || 0} 条，跳过 ${result.skipped || 0} 条`, 'success');
          }
        } catch (error) {
          errorEl.textContent = error.message;
          errorEl.hidden = false;
          submit.disabled = false;
          submit.innerHTML = `${icon('upload', 15)} 开始导入`;
        }
      });
    },
  });
}

/* ---------------------------- export ------------------------------ */

function download(filename, data, mime) {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function openExportModal() {
  openModal({
    title: '导出数据',
    size: 'md',
    body: `
      <div class="export-list">
        <div class="export-row">
          <span class="export-icon">${icon('shield', 20)}</span>
          <div class="export-info"><strong>KDBX 加密数据库</strong><p>推荐。与 KeePassXC 完全兼容，保留全部字段和 2FA。</p></div>
          <button class="btn primary small" data-export="kdbx">导出</button>
        </div>
        <div class="export-row">
          <span class="export-icon">${icon('grid', 20)}</span>
          <div class="export-info"><strong>CSV 表格</strong><p>KeePassXC 列格式，包含明文密码和 2FA 密钥。</p></div>
          <button class="btn small" data-export="csv">导出</button>
        </div>
        <div class="export-row">
          <span class="export-icon">${icon('save', 20)}</span>
          <div class="export-info"><strong>JSON 备份</strong><p>完整明文备份，适合迁移到自建服务。</p></div>
          <button class="btn small" data-export="json">导出</button>
        </div>
      </div>
      <div class="modal-note">${icon('alert', 15)} CSV / JSON 含明文密钥，请只保存到可信位置。</div>
    `,
    onMount: (modal) => {
      modal.querySelectorAll('[data-export]').forEach((button) => {
        button.addEventListener('click', async () => {
          const kind = button.dataset.export;
          button.disabled = true;
          try {
            if (kind === 'kdbx') {
              const response = await send('entries.exportKdbx');
              download(response.filename, base64ToBytes(response.dataBase64), 'application/octet-stream');
            } else if (kind === 'csv') {
              const response = await send('entries.exportCsv');
              download(response.filename, `\uFEFF${response.text}`, 'text/csv;charset=utf-8');
            } else {
              const response = await send('entries.exportJson');
              download(response.filename, response.text, 'application/json');
            }
            toast('已开始下载', 'success');
          } catch (error) {
            toast(error.message, 'error');
          } finally {
            button.disabled = false;
          }
        });
      });
    },
  });
}


/* ---------------------------- entry history ---------------------------- */

function historyDiffLabel(snapshot, prev) {
  const fields = [
    ['title', '名称'],
    ['username', '用户名'],
    ['password', '密码'],
    ['url', '网址'],
    ['email', '关联邮箱'],
    ['phone', '手机号'],
    ['recovery', '恢复编码'],
    ['icon', '图标'],
    ['notes', '备注'],
  ];
  const changed = [];
  for (const [key, label] of fields) {
    const before = String(prev?.[key] ?? '');
    const after = String(snapshot[key] ?? '');
    if (before !== after) {
      changed.push(label);
    }
  }
  if (Boolean(prev?.otp?.settings) !== Boolean(snapshot.otp?.settings)) {
    changed.push('2FA');
  }
  return changed.length ? changed.join('、') : '无字段差异';
}

function historyRow(snapshot, prev, index) {
  const time = formatTime(snapshot.updatedAt) || '未知时间';
  return `<tr>
    <td class="col-h-index">${index + 1}</td>
    <td class="col-h-time">${escapeHtml(time)}</td>
    <td class="col-h-title"><span class="cell-ellipsis" title="${attr(snapshot.title || '')}">${escapeHtml(snapshot.title || '—')}</span></td>
    <td class="col-h-user"><span class="cell-ellipsis" title="${attr(snapshot.username || '')}">${escapeHtml(snapshot.username || '—')}</span></td>
    <td class="col-h-changes">${escapeHtml(historyDiffLabel(snapshot, prev))}</td>
    <td class="col-h-actions"><button type="button" class="btn small" data-history-restore="${snapshot.historyIndex}">恢复此版本</button></td>
  </tr>`;
}

async function openHistoryModal() {
  const draft = state.draft;
  if (!draft?.id) {
    return;
  }
  let history = [];
  try {
    const response = await send('entries.history', { id: draft.id });
    history = response.history || [];
  } catch (error) {
    toast(error.message, 'error');
    return;
  }

  if (state.dirty) {
    toast('先保存或取消当前修改，再查看历史', 'warn');
    return;
  }

  const rows = history
    .map((snapshot, i) => historyRow(snapshot, history[i + 1] || null, i))
    .join('');

  openModal({
    title: `历史版本 · ${draft.title || '未命名'}`,
    size: 'lg',
    body: history.length
      ? `<div class="table-wrap history-table-wrap">
          <table class="account-table history-table">
            <thead>
              <tr>
                <th class="col-h-index">#</th>
                <th class="col-h-time">保存时间</th>
                <th class="col-h-title">名称</th>
                <th class="col-h-user">用户名</th>
                <th class="col-h-changes">相对上一版的变化</th>
                <th class="col-h-actions">操作</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <p class="field-hint">共 ${history.length} 个历史版本（KDBX 内建，随库文件一起导出）。恢复会先把当前内容也存入历史，所以随时可以再撤销。</p>`
      : `<div class="empty small">
          <div class="empty-icon">${icon('history', 28)}</div>
          <h2>还没有历史</h2>
          <p>每次保存账号时都会自动记录一个版本。</p>
        </div>`,
    onMount: (modal) => {
      modal.querySelectorAll('[data-history-restore]').forEach((button) => {
        button.addEventListener('click', async () => {
          const historyIndex = Number(button.dataset.historyRestore);
          const target = history.find((item) => item.historyIndex === historyIndex);
          const proceed = await confirmDialog({
            title: '恢复这个版本？',
            message: `将把账号恢复为「${formatTime(target?.updatedAt) || '该时间点'}」的内容。当前内容也会存入历史，可再次撤销。`,
            confirmLabel: '恢复',
          });
          if (!proceed) {
            return;
          }
          try {
            const response = await send('entries.restoreHistory', { id: draft.id, historyIndex });
            await loadEntries();
            state.selectedId = response.entry.id;
            state.draft = toDraft(response.entry);
            state.dirty = false;
            state.secretRevealed = false;
            renderAll();
            toast('已恢复到历史版本', 'success');
            closeModal(false);
          } catch (error) {
            toast(error.message, 'error');
          }
        });
      });
    },
  });
}

/* ---------------------------- settings ---------------------------- */

function openSettingsModal() {
  const settings = state.settings;
  const autoLockOptions = [
    [1, '1 分钟'],
    [5, '5 分钟'],
    [10, '10 分钟'],
    [15, '15 分钟'],
    [30, '30 分钟'],
    [60, '1 小时'],
    [0, '从不'],
  ];
  const clipboardOptions = [
    [0, '不自动清除'],
    [10, '10 秒'],
    [20, '20 秒'],
    [30, '30 秒'],
    [60, '60 秒'],
  ];
  const codeModeOptions = [
    ['ondemand', '点击后显示（推荐）'],
    ['always', '常显并自动刷新'],
  ];

  openModal({
    title: '设置',
    size: 'lg',
    body: `
      <section class="settings-section">
        <h3>安全</h3>
        <div class="settings-grid">
          <label class="field"><span>自动锁定</span>
            <select id="set-autolock">${autoLockOptions
              .map(([value, label]) => `<option value="${value}" ${Number(settings.autoLockMinutes) === value ? 'selected' : ''}>${label}</option>`)
              .join('')}</select>
          </label>
          <label class="field"><span>剪贴板自动清除</span>
            <select id="set-clipboard">${clipboardOptions
              .map(([value, label]) => `<option value="${value}" ${Number(settings.clipboardClearSeconds) === value ? 'selected' : ''}>${label}</option>`)
              .join('')}</select>
          </label>
          <label class="field"><span>主题</span>
            <select id="set-theme">
              <option value="system" ${settings.theme === 'system' ? 'selected' : ''}>跟随系统</option>
              <option value="light" ${settings.theme === 'light' ? 'selected' : ''}>浅色</option>
              <option value="dark" ${settings.theme === 'dark' ? 'selected' : ''}>深色</option>
            </select>
          </label>
          <label class="field"><span>验证码显示</span>
            <select id="set-code-mode">${codeModeOptions
              .map(([value, label]) => `<option value="${value}" ${(settings.codeMode || 'ondemand') === value ? 'selected' : ''}>${label}</option>`)
              .join('')}</select>
          </label>
        </div>
        <label class="check"><input type="checkbox" id="set-hide" ${settings.hideCodes ? 'checked' : ''}> <span>验证码显示后默认模糊（悬停可看）</span></label>
        <div class="settings-actions"><button class="btn primary" id="btn-save-settings">保存设置</button></div>
      </section>

      <section class="settings-section">
        <h3>外部备份</h3>
        <div class="backup-status" id="backup-status"><span class="muted">检查备份目录状态…</span></div>
        <div class="backup-actions">
          <button type="button" class="btn" id="btn-backup-choose">${icon('folder', 15)} 选择备份文件夹</button>
          <button type="button" class="btn" id="btn-backup-now">${icon('save', 15)} 立即备份</button>
          <button type="button" class="btn ghost" id="btn-backup-clear">取消备份</button>
        </div>
        <label class="check"><input type="checkbox" id="set-backup-auto" ${settings.backupAuto !== false ? 'checked' : ''}> <span>每次保存账号后自动备份</span></label>
        <p class="field-hint">固定写一个 sitevault-backup.kdbx，每次备份直接覆盖。文件夹在浏览器之外，插件被卸载文件仍在；重装后导入该 .kdbx 即可恢复全部数据。</p>
      </section>

      <section class="settings-section">
        <h3>保险库</h3>
        <form id="rename-form" class="settings-form">
          <label class="field"><span>保险库名称</span><input name="vaultName" maxlength="60" value="${attr(state.meta?.name || '我的钥匣')}" placeholder="我的钥匣"></label>
          <p class="form-error" data-error hidden></p>
          <button class="btn" type="submit">保存名称</button>
        </form>
        <p class="field-hint">名称保存在 KDBX 元数据里，KeePassXC 打开时显示为数据库名称。</p>
      </section>

      <section class="settings-section">
        <h3>修改主密码</h3>
        <form id="password-form" class="settings-form">
          <label class="field"><span>当前主密码</span><input name="current" type="password" autocomplete="off"></label>
          <label class="field"><span>新主密码</span><input name="next" type="password" autocomplete="new-password" placeholder="输入新主密码"></label>
          <label class="field"><span>确认新密码</span><input name="confirm" type="password" autocomplete="new-password"></label>
          <p class="form-error" data-error hidden></p>
          <button class="btn" type="submit">更新主密码</button>
        </form>
        <p class="field-hint">修改后会立即用新的主密码重新加密并保存数据库。</p>
      </section>

      <section class="settings-section danger-zone">
        <h3>危险操作</h3>
        <p>清空本浏览器中的保险库与全部设置，此操作无法撤销。</p>
        <button class="btn danger ghost" id="btn-reset">清空本地数据</button>
      </section>

      <p class="about-line">钥匣 v1.0.0 · KDBX 4 · 完全离线，不发起任何网络请求</p>
    `,
    onMount: (modal) => {
      modal.querySelector('#btn-save-settings').addEventListener('click', async () => {
        const patch = {
          backupAuto: modal.querySelector('#set-backup-auto')?.checked !== false,
          autoLockMinutes: Number(modal.querySelector('#set-autolock').value),
          clipboardClearSeconds: Number(modal.querySelector('#set-clipboard').value),
          hideCodes: modal.querySelector('#set-hide').checked,
          codeMode: modal.querySelector('#set-code-mode').value,
          theme: modal.querySelector('#set-theme').value,
        };
        try {
          const response = await send('settings.update', { settings: patch });
          state.settings = { ...state.settings, ...response.settings };
          applyTheme(state.settings.theme || 'system');
          document.body.classList.toggle('hide-codes', Boolean(state.settings.hideCodes));
          state.totp.setMode(state.settings.codeMode || 'ondemand');
          toast('设置已保存', 'success');
        } catch (error) {
          toast(error.message, 'error');
        }
      });

      const refreshBackupStatus = async () => {
        const box = modal.querySelector('#backup-status');
        if (!box) {
          return;
        }
        try {
          const response = await send('backup.status');
          if (!response.configured) {
            box.innerHTML = '<span class="muted">未配置：选择一个文件夹后自动开启</span>';
          } else {
            box.innerHTML = `<span class="backup-ok">${icon('check', 13)} ${escapeHtml(response.folderName)}${response.permission === 'granted' ? '' : '（需重新授权）'}</span>`;
          }
        } catch {
          box.innerHTML = '<span class="muted">状态不可用</span>';
        }
      };
      refreshBackupStatus();

      modal.querySelector('#btn-backup-choose')?.addEventListener('click', async () => {
        try {
          // showDirectoryPicker only exists on window: run it here in the page,
          // not in the service worker.
          const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
          await storeBackupHandle(handle);
          toast(`备份目录：${handle.name}`, 'success');
          await refreshBackupStatus();
          const result = await send('backup.now');
          if (result.result.written) {
            toast(`已备份：${result.result.written}`, 'success');
          }
        } catch (error) {
          if (error && error.name === 'AbortError') {
            return; // user closed the picker
          }
          toast(error.message || '未选择目录', 'info');
        }
      });

      modal.querySelector('#btn-backup-now')?.addEventListener('click', async () => {
        try {
          const response = await send('backup.now');
          if (response.result.skipped) {
            const reasons = {
              'no-dir': '请先选择备份文件夹',
              'no-vault': '暂无可备份的数据',
              'no-permission': '备份目录需重新授权（重新选择一次文件夹）',
            };
            toast(reasons[response.result.reason] || '备份未执行', 'warn');
          } else {
            toast(`已备份：${response.result.written}`, 'success');
          }
        } catch (error) {
          toast(error.message, 'error');
        }
      });

      modal.querySelector('#btn-backup-clear')?.addEventListener('click', async () => {
        const proceed = await confirmDialog({
          title: '取消自动备份？',
          message: '只是不再写入备份，已写入文件夹的备份文件不会被删除。',
          confirmLabel: '取消备份',
        });
        if (!proceed) {
          return;
        }
        await send('backup.clear');
        await refreshBackupStatus();
        toast('已取消外部备份', 'info');
      });

      const renameForm = modal.querySelector('#rename-form');
      renameForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const errorEl = renameForm.querySelector('[data-error]');
        const name = String(new FormData(renameForm).get('vaultName') || '').trim();
        errorEl.hidden = true;
        if (!name) {
          errorEl.textContent = '保险库名称不能为空';
          errorEl.hidden = false;
          return;
        }
        const button = renameForm.querySelector('button[type="submit"]');
        button.disabled = true;
        try {
          const response = await send('vault.rename', { name });
          state.meta = response.meta || state.meta;
          state.status = { ...state.status, meta: response.meta };
          renderStats();
          toast('保险库名称已更新', 'success');
        } catch (error) {
          errorEl.textContent = error.message;
          errorEl.hidden = false;
        } finally {
          button.disabled = false;
        }
      });

      const passwordForm = modal.querySelector('#password-form');
      passwordForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const data = new FormData(passwordForm);
        const errorEl = passwordForm.querySelector('[data-error]');
        const next = String(data.get('next') || '');
        const confirm = String(data.get('confirm') || '');
        errorEl.hidden = true;
        if (!next.length) {
          errorEl.textContent = '新主密码不能为空';
          errorEl.hidden = false;
          return;
        }
        if (next !== confirm) {
          errorEl.textContent = '两次输入的新密码不一致';
          errorEl.hidden = false;
          return;
        }
        const button = passwordForm.querySelector('button[type="submit"]');
        button.disabled = true;
        try {
          await send('vault.changePassword', { current: String(data.get('current') || ''), next });
          passwordForm.reset();
          toast('主密码已更新', 'success');
        } catch (error) {
          errorEl.textContent = error.message;
          errorEl.hidden = false;
        } finally {
          button.disabled = false;
        }
      });

      modal.querySelector('#btn-reset').addEventListener('click', async () => {
        const proceed = await confirmDialog({
          title: '清空本地数据？',
          message: '将删除本浏览器中的保险库、全部账号和设置。该操作无法撤销，请先导出备份。',
          confirmLabel: '清空并删除',
          danger: true,
        });
        if (!proceed) {
          return;
        }
        try {
          await send('vault.reset');
          closeModal(false);
          state.entries = [];
          state.draft = null;
          state.selectedId = null;
          state.selectedSite = null;
          state.dirty = false;
          state.totp.stop();
          state.meta = null;
          applyState(await send('vault.status'));
          showSetup();
          toast('已清空本地数据', 'success');
        } catch (error) {
          toast(error.message, 'error');
        }
      });
    },
  });
}

/* ---------------------------- QR scan ----------------------------- */

function openScanModal() {
  let stream = null;
  let scanTimer = null;

  const cleanup = () => {
    if (scanTimer) {
      clearInterval(scanTimer);
      scanTimer = null;
    }
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      stream = null;
    }
  };

  openModal({
    title: '扫描 2FA 二维码',
    size: 'md',
    body: `
      <div class="scan-actions">
        <button class="btn" id="scan-upload">${icon('image', 16)} 上传图片</button>
        <button class="btn" id="scan-camera">${icon('camera', 16)} 使用摄像头</button>
      </div>
      <div class="scan-stage" id="scan-stage">
        <div class="scan-placeholder">${icon('qr', 54)}<p>二维码应包含 otpauth:// 链接</p></div>
      </div>
      <input type="file" id="scan-file" accept="image/*" hidden>
      <p class="form-error" id="scan-error" hidden></p>
    `,
    onClose: cleanup,
    onMount: (modal) => {
      const stage = modal.querySelector('#scan-stage');
      const fileInput = modal.querySelector('#scan-file');
      const errorEl = modal.querySelector('#scan-error');

      const showError = (message) => {
        errorEl.textContent = message;
        errorEl.hidden = false;
      };

      const applyScan = (value) => {
        const input = $('#f-otp');
        const text = String(value || '').trim();
        if (!input) {
          showError('请先选中一个账号，再扫描二维码');
          return;
        }
        if (!isOtpAuthUri(text) && !/^[A-Za-z2-7\s=]+$/.test(text)) {
          showError('二维码内容不是 otpauth:// 链接或 Base32 密钥');
          return;
        }
        input.value = text;
        applyOtpText(text);
        if (state.draft) {
          state.dirty = true;
        }
        closeModal(false);
        toast('已识别 2FA 密钥', 'success');
      };

      modal.querySelector('#scan-upload').addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        if (!file) {
          return;
        }
        errorEl.hidden = true;
        try {
          const value = await decodeQrFile(file);
          if (!value) {
            throw new Error('图片中没有识别到二维码');
          }
          applyScan(value);
        } catch (error) {
          showError(error.message);
        }
      });

      modal.querySelector('#scan-camera').addEventListener('click', async () => {
        errorEl.hidden = true;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'environment' },
            audio: false,
          });
          stage.innerHTML = `<video id="scan-video" playsinline muted></video><div class="scan-frame"></div>`;
          const video = stage.querySelector('video');
          video.srcObject = stream;
          await video.play();

          const canvas = document.createElement('canvas');
          scanTimer = window.setInterval(() => {
            if (!video.videoWidth) {
              return;
            }
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const context = canvas.getContext('2d', { willReadFrequently: true });
            context.drawImage(video, 0, 0);
            const image = context.getImageData(0, 0, canvas.width, canvas.height);
            const result = jsQR(image.data, image.width, image.height, {
              inversionAttempts: 'attemptBoth',
            });
            if (result?.data) {
              cleanup();
              applyScan(result.data);
            }
          }, 350);
        } catch (error) {
          showError(`无法使用摄像头：${error.message}`);
        }
      });
    },
  });
}

async function decodeQrFile(file) {
  const bitmap = await createImageBitmap(file);
  const maxSize = 1400;
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  const result = jsQR(image.data, image.width, image.height, {
    inversionAttempts: 'attemptBoth',
  });
  return result?.data || '';
}

/* ---------------------------- QR export --------------------------- */

function openQrModal() {
  const draft = state.draft;
  if (!draft?.otp?.settings) {
    return;
  }
  const uri =
    draft.otp.raw && isOtpAuthUri(draft.otp.raw)
      ? draft.otp.raw
      : settingsToUri(draft.otp.settings, {
          issuer: draft.site || siteKeyOf(draft.url) || draft.title,
          account: draft.username || draft.title,
        });

  let svg = '';
  try {
    const qr = qrcode(0, 'M');
    qr.addData(uri);
    qr.make();
    svg = qr.createSvgTag({ cellSize: 5, margin: 1, scalable: true });
  } catch {
    svg = '';
  }

  openModal({
    title: '两步验证二维码',
    size: 'sm',
    body: `<div class="qr-box">${svg || '<p class="muted">无法生成二维码</p>'}</div>
      <p class="field-hint">用手机上的 Authenticator 扫码添加。二维码包含密钥，请勿外传。</p>
      <div class="code-line"><code>${escapeHtml(uri)}</code><button class="icon-btn" data-copy-uri title="复制链接">${icon('copy', 15)}</button></div>`,
    onMount: (modal) => {
      modal.querySelector('[data-copy-uri]')?.addEventListener('click', () => {
        copyText(uri, { label: 'otpauth 链接已复制', clearAfter: 0 });
      });
    },
  });
}

/* ------------------------------------------------------------------ */

function autoLockLabel(minutes) {
  if (!minutes) {
    return '从不';
  }
  if (minutes >= 60) {
    return `${Math.round(minutes / 60)} 小时`;
  }
  return `${minutes} 分钟`;
}

bootstrap().catch((error) => showFatal(error.message));
