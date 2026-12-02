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
} from './common.js';
import { matchingEntries } from '../lib/sites.js';
import { SITE_PRESETS, DEFAULT_CATEGORIES, categoryLabel, categoryColor, matchPresetForUrl, mergePresets } from '../lib/presets.js';
import { generateTotp } from '../lib/totp.js';

const state = {
  status: null,
  meta: null,
  entries: [],
  settings: {},
  tab: null,
  query: '',
  expanded: new Set(),
  collapsed: new Set(),
  presets: SITE_PRESETS,
  presetStore: { custom: [], overrides: {}, categories: DEFAULT_CATEGORIES },
  categories: DEFAULT_CATEGORIES,
  totp: createTotpController(),
};

const main = $('#main');
const footer = $('#footer');

function autoLockLabel(minutes) {
  if (!minutes) {
    return '从不';
  }
  if (minutes >= 60) {
    return `${Math.round(minutes / 60)} 小时`;
  }
  return `${minutes} 分钟`;
}

async function getActiveTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && /^https?:/i.test(tab.url || '')) {
      return { id: tab.id, url: tab.url, title: tab.title || '' };
    }
  } catch {
    // activeTab permission may not be granted yet.
  }
  return null;
}

function currentHost() {
  if (!state.tab?.url) {
    return '';
  }
  try {
    return new URL(state.tab.url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function setChromeVisibility(unlocked) {
  $('#btn-lock').hidden = !unlocked;
  $('#btn-lock').disabled = !unlocked;
}

async function bootstrap() {
  $('#brand-logo').innerHTML = icon('lock', 16);
  $('#btn-manager').innerHTML = icon('settings', 18);
  $('#btn-lock').innerHTML = icon('lock', 18);

  $('#btn-manager').addEventListener('click', () => openManager());
  $('#btn-lock').addEventListener('click', async () => {
    try {
      await send('vault.lock');
    } catch {
      // Locking is best effort; render will reflect the real state.
    }
    state.entries = [];
    state.totp.stop();
    await refresh();
  });

  main.addEventListener('click', onClick);
  main.addEventListener('input', onInput);
  main.addEventListener('keydown', onKeydown);

  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => {
    applyTheme(state.settings.theme || 'system');
  });

  state.tab = await getActiveTab();
  await refresh();
}

async function refresh() {
  try {
    state.status = await send('vault.status');
  } catch (error) {
    renderFatal(error.message);
    return;
  }
  state.settings = state.status.settings || {};
  state.meta = state.status.meta || null;
  try {
    const presetResponse = await send('presets.get');
    state.presetStore = presetResponse.store || { custom: [], overrides: {} };
    state.categories = state.presetStore?.categories || DEFAULT_CATEGORIES;
    state.presets = mergePresets(SITE_PRESETS, state.presetStore.custom, state.presetStore.overrides, state.categories);
  } catch {
    state.presets = SITE_PRESETS;
    state.categories = DEFAULT_CATEGORIES;
  }
  applyTheme(state.settings.theme || 'system');
  document.body.classList.toggle('hide-codes', Boolean(state.settings.hideCodes));
  setChromeVisibility(Boolean(state.status.unlocked));

  if (!state.status.exists) {
    renderCreate();
    return;
  }
  if (!state.status.unlocked) {
    renderLocked();
    return;
  }
  await renderVault();
}

function renderFatal(message) {
  main.innerHTML = `<div class="fatal">${icon('alert', 28)}<p>${escapeHtml(message)}</p><button class="btn" id="retry">重试</button></div>`;
  $('#retry')?.addEventListener('click', () => refresh());
  footer.innerHTML = '';
}

function renderCreate() {
  state.totp.stop();
  footer.innerHTML = `<span>${icon('shield', 13)} 本地加密 · 兼容 KDBX</span>`;
  main.innerHTML = `
    <section class="auth">
      <div class="auth-mark">${icon('shield', 30)}</div>
      <h1>创建你的钥匣</h1>
      <p class="muted">账号密码和 2FA 验证码存进一个本地加密的 KDBX 数据库，只有你能打开。</p>
      <form id="create-form" class="stack" autocomplete="off">
        <label class="field"><span>保险库名称</span><input name="name" value="我的钥匣" maxlength="60"></label>
        <label class="field"><span>主密码</span><input name="password" type="password" autocomplete="new-password" placeholder="输入主密码" required></label>
        <label class="field"><span>确认主密码</span><input name="confirm" type="password" autocomplete="new-password" placeholder="再输入一次" required></label>
        <p class="form-error" data-error hidden></p>
        <button class="btn primary block" type="submit">创建保险库</button>
      </form>
      <div class="auth-links">
        <button class="link" id="to-import">导入现有 KDBX / CSV</button>
      </div>
      <p class="hint">${icon('info', 13)} 主密码无法找回，请务必牢记。</p>
    </section>`;

  $('#to-import').addEventListener('click', () => openManager('?import=1'));
  $('#create-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const password = String(data.get('password') || '');
    const confirm = String(data.get('confirm') || '');
    const errorEl = $('[data-error]', form);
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
    const button = $('button[type="submit"]', form);
    button.disabled = true;
    button.textContent = '正在创建…';
    try {
      await send('vault.create', { password, name: String(data.get('name') || '').trim() || '我的钥匣' });
      toast('保险库已创建', 'success');
      await refresh();
    } catch (error) {
      errorEl.textContent = error.message;
      errorEl.hidden = false;
      button.disabled = false;
      button.textContent = '创建保险库';
    }
  });
}

function renderLocked() {
  state.totp.stop();
  footer.innerHTML = `<span>${icon('lock', 13)} 自动锁定 ${autoLockLabel(state.settings.autoLockMinutes)}</span>`;
  main.innerHTML = `
    <section class="auth">
      <div class="auth-mark">${icon('lock', 28)}</div>
      <h1>保险库已锁定</h1>
      <p class="muted">${escapeHtml(state.meta?.name || '我的钥匣')}</p>
      <form id="unlock-form" class="stack" autocomplete="off">
        <label class="field"><span>主密码</span><input name="password" type="password" autocomplete="current-password" placeholder="输入主密码" autofocus required></label>
        <p class="form-error" data-error hidden></p>
        <button class="btn primary block" type="submit">解锁</button>
      </form>
      <div class="auth-links">
        <button class="link" id="to-import">导入 / 恢复数据库</button>
      </div>
      <p class="hint">${icon('clock', 13)} ${autoLockLabel(state.settings.autoLockMinutes)}无操作后自动锁定</p>
    </section>`;

  $('#to-import').addEventListener('click', () => openManager('?import=1'));
  const input = $('input[name="password"]');
  window.setTimeout(() => input?.focus(), 30);

  $('#unlock-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const errorEl = $('[data-error]', form);
    const button = $('button[type="submit"]', form);
    errorEl.hidden = true;
    button.disabled = true;
    button.textContent = '正在解锁…';
    try {
      await send('vault.unlock', { password: String(new FormData(form).get('password') || '') });
      await refresh();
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

async function renderVault() {
  try {
    const response = await send('entries.list');
    state.entries = response.entries || [];
    state.meta = response.meta || state.meta;
    state.settings = response.settings || state.settings;
  } catch (error) {
    if (error.code === 'LOCKED') {
      renderLocked();
      return;
    }
    renderFatal(error.message);
    return;
  }
  applyTheme(state.settings.theme || 'system');
  document.body.classList.toggle('hide-codes', Boolean(state.settings.hideCodes));
  state.totp.setMode(state.settings.codeMode || 'ondemand');

  main.innerHTML = `
    <div class="search-box">
      ${icon('search', 16)}
      <input id="search" type="search" placeholder="搜索网站、账号…" value="${attr(state.query)}" autocomplete="off" spellcheck="false">
      <kbd>/</kbd>
    </div>
    <div id="list-area" class="list-area"></div>`;

  renderList();

  footer.innerHTML = `<span>${icon('lock', 13)} 自动锁定 ${autoLockLabel(state.settings.autoLockMinutes)}</span><span class="footer-save">${icon('clock', 13)} ${escapeHtml(formatTime(state.meta?.updatedAt) || '未保存')}</span>`;

  $('#search').addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.target.value = '';
      state.query = '';
      renderList();
    }
  });

  state.totp.start();
}

function matchesQuery(entry) {
  if (!state.query.trim()) {
    return true;
  }
  const needle = state.query.trim().toLowerCase();
  return [entry.title, entry.username, entry.site, entry.url, entry.email, entry.phone]
    .filter(Boolean)
    .some((value) => String(value).toLowerCase().includes(needle));
}

function compareAccounts(a, b) {
  return (a.username || a.title || '').localeCompare(b.username || b.title || '', 'zh-CN');
}

function groupBySite(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const key = entry.site || '未分类';
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(entry);
  }
  return Array.from(groups.entries())
    .map(([site, siteEntries]) => [site, siteEntries.sort(compareAccounts)])
    .sort((a, b) => a[0].localeCompare(b[0], 'zh-CN'));
}

function entryCard(entry) {
  const hasOtp = Boolean(entry.otp?.settings);
  const site = entry.site || '未分类';
  const username = entry.username || entry.title || '无用户名';
  const label = entry.title && entry.title !== site && entry.title !== username ? entry.title : '';
  const preset = matchPresetForUrl(entry.url || entry.site, state.presets);
  const category = entry.category || preset?.category || 'other';
  const tagText = label || preset?.name || (entry.category ? categoryLabel(category, state.categories) : '');
  const tagTitle = [label, categoryLabel(category, state.categories)].filter(Boolean).join(' · ');
  const tagColor = categoryColor(category, state.categories);
  const tagClass = `site-tag site-tag-${category} site-tag-custom`;
  const recoveryCount = (entry.recovery || '')
    .split(String.fromCharCode(10))
    .filter((line) => line.trim()).length;
  const hasContact = Boolean(entry.email || entry.phone || recoveryCount);
  return `<article class="entry-card" data-entry="${attr(entry.id)}">
    <div class="entry-main">
      ${avatarHtml({ site: entry.site, url: entry.url, logo: entry.icon || preset?.logo || preset?.logoPath || '', allowFavicon: !preset || preset.custom === true, size: 30 })}
      <div class="entry-info">
        <button class="entry-username" data-act="copy-user" title="复制用户名">${escapeHtml(username)}</button>
        <div class="entry-sub">
          <span class="entry-site">${escapeHtml(site)}</span>${
            tagText
              ? `<span class="sub-dot">·</span><span class="${tagClass}" style="--tag-override:${attr(tagColor)}" title="${attr(tagTitle)}">${escapeHtml(tagText)}</span>`
              : ''
          }
        </div>
      </div>
      <div class="entry-tools">
        <button class="icon-btn" data-act="copy-pass" title="复制密码">${icon('key', 16)}</button>
        <button class="icon-btn" data-act="fill" title="填入当前页面">${icon('fill', 16)}</button>
        <button class="icon-btn" data-act="edit" title="在管理器中编辑">${icon('edit', 15)}</button>
      </div>
    </div>
    ${
      hasContact
        ? `<div class="entry-contact">
            ${entry.email ? `<button type="button" class="contact-item" data-act="copy-email" title="复制关联邮箱：${attr(entry.email)}">${icon('mail', 11)}<span>${escapeHtml(entry.email)}</span></button>` : ''}
            ${entry.phone ? `<button type="button" class="contact-item" data-act="copy-phone" title="复制关联手机号：${attr(entry.phone)}">${icon('phone', 11)}<span>${escapeHtml(entry.phone)}</span></button>` : ''}
            ${recoveryCount ? `<button type="button" class="contact-item recovery" data-act="edit" title="在管理器中查看 ${recoveryCount} 条恢复编码">${icon('lifeBuoy', 11)}<span>恢复码 ${recoveryCount}</span></button>` : ''}
          </div>`
        : ''
    }
    ${
      hasOtp
        ? `<button class="otp-strip" data-act="copy-code" title="点击查看验证码">
            <span class="otp-code placeholder" data-code-ref="${attr(entry.id)}">点击查看验证码</span>
            <span class="otp-meta" data-seconds>查看</span>
            <i class="otp-bar" data-bar-ref="${attr(entry.id)}"></i>
          </button>`
        : ''
    }
  </article>`;
}

function siteBlock([site, entries]) {
  const first = entries[0];
  const preset = first ? matchPresetForUrl(first.url || first.site, state.presets) : null;
  const expanded = state.query.trim()
    ? true
    : state.tab?.url
      ? state.expanded.has(site)
      : !state.collapsed.has(site);
  return `<section class="site-block">
    <button class="site-row" data-site="${attr(site)}" aria-expanded="${expanded}">
      ${avatarHtml({ site, url: first?.url, logo: first?.icon || preset?.logo || preset?.logoPath || '', allowFavicon: !preset || preset.custom === true, size: 26 })}
      <span class="site-name">${escapeHtml(site)}</span>
      <span class="site-count">${entries.length}</span>
      <span class="chev">${icon(expanded ? 'chevronDown' : 'chevronRight', 16)}</span>
    </button>
    ${expanded ? `<div class="cards">${entries.map(entryCard).join('')}</div>` : ''}
  </section>`;
}

function renderList() {
  const area = $('#list-area');
  if (!area) {
    return;
  }
  const filtered = state.entries.filter(matchesQuery);

  if (state.entries.length === 0) {
    area.innerHTML = `<div class="empty">
      <div class="empty-icon">${icon('shield', 32)}</div>
      <h2>还没有账号</h2>
      <p>添加第一个网站账号，或导入现有的数据库。</p>
      <div class="empty-actions">
        <button class="btn primary" data-act="new-entry">${icon('plus', 15)} 添加账号</button>
        <button class="btn" data-act="import">${icon('upload', 15)} 导入</button>
      </div>
    </div>`;
    state.totp.clear();
    return;
  }

  if (filtered.length === 0) {
    area.innerHTML = `<div class="empty small">
      <div class="empty-icon">${icon('search', 26)}</div>
      <h2>没有匹配的账号</h2>
      <p>换个关键词试试。</p>
    </div>`;
    state.totp.clear();
    return;
  }

  let current = [];
  let rest = filtered;
  if (state.tab?.url) {
    const match = matchingEntries(filtered, state.tab.url);
    current = [...match.exact, ...match.sameSite].sort(compareAccounts);
    if (current.length > 0) {
      const currentIds = new Set(current.map((entry) => entry.id));
      rest = filtered.filter((entry) => !currentIds.has(entry.id));
    }
  }
  const groups = groupBySite(rest);

  area.innerHTML = `
    ${
      current.length
        ? `<section class="group current">
            <div class="group-head">
              ${icon('globe', 14)}
              <span>当前网站 · ${escapeHtml(currentHost())}</span>
              <span class="count">${current.length}</span>
            </div>
            <div class="cards">${current.map(entryCard).join('')}</div>
          </section>`
        : ''
    }
    ${
      groups.length
        ? `<div class="section-label"><span>${current.length ? '其他站点' : '全部站点'}</span><span>${groups.length} 个网站</span></div>
           <div class="site-list">${groups.map(siteBlock).join('')}</div>`
        : ''
    }
    ${!current.length && !groups.length ? `<div class="hint-line">${icon('info', 14)} 试试搜索其他关键词</div>` : ''}
  `;

  wireTotp();
  bindAvatars(area);
}

function wireTotp() {
  state.totp.clear();
  const codeEls = new Map(
    Array.from(main.querySelectorAll('[data-code-ref]')).map((el) => [el.dataset.codeRef, el])
  );
  const barEls = new Map(
    Array.from(main.querySelectorAll('[data-bar-ref]')).map((el) => [el.dataset.barRef, el])
  );
  for (const entry of state.entries) {
    if (!entry.otp?.settings) {
      continue;
    }
    const codeEl = codeEls.get(entry.id);
    if (!codeEl) {
      continue;
    }
    const strip = codeEl.closest('.otp-strip');
    state.totp.add(entry.id, entry.otp.settings, {
      codeEl,
      stripEl: strip,
      secondsEl: strip?.querySelector('[data-seconds]'),
      barEl: barEls.get(entry.id),
    });
  }
}

function findEntry(id) {
  return state.entries.find((entry) => entry.id === id) || null;
}

async function onClick(event) {
  const actionEl = event.target.closest('[data-act]');
  if (actionEl) {
    const act = actionEl.dataset.act;
    const card = actionEl.closest('[data-entry]');
    const entry = card ? findEntry(card.dataset.entry) : null;

    if (act === 'new-entry' || act === 'import') {
      openManager(act === 'import' ? '?import=1' : '?new=1');
      return;
    }
    if (!entry) {
      return;
    }
    const clearAfter = state.settings.clipboardClearSeconds ?? 20;

    if (act === 'copy-user') {
      await copyText(entry.username, { label: '用户名已复制', clearAfter });
      return;
    }
    if (act === 'copy-pass') {
      await copyText(entry.password, { label: '密码已复制', clearAfter });
      return;
    }
    if (act === 'copy-email') {
      await copyText(entry.email, { label: '关联邮箱已复制', clearAfter });
      return;
    }
    if (act === 'copy-phone') {
      await copyText(entry.phone, { label: '关联手机号已复制', clearAfter });
      return;
    }
    if (act === 'edit') {
      openManager(`?edit=${encodeURIComponent(entry.id)}`);
      return;
    }
    if (act === 'copy-code') {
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
        toast(error.message || '无法生成验证码', 'error');
      }
      return;
    }
    if (act === 'fill') {
      if (!state.tab) {
        toast('当前页面不支持填充', 'warn');
        return;
      }
      actionEl.classList.add('busy');
      try {
        const response = await send('autofill.run', { tabId: state.tab.id, entryId: entry.id });
        const filled = response.result?.filled || {};
        if (filled.username || filled.password || filled.totp) {
          toast('已填入当前页面', 'success');
          window.setTimeout(() => window.close(), 450);
        } else {
          toast('没有找到可填充的输入框', 'warn');
        }
      } catch (error) {
        toast(error.message, 'error');
      } finally {
        actionEl.classList.remove('busy');
      }
    }
  }

  const siteRow = event.target.closest('[data-site]');
  if (siteRow) {
    const site = siteRow.dataset.site;
    const set = state.tab?.url ? state.expanded : state.collapsed;
    if (set.has(site)) {
      set.delete(site);
    } else {
      set.add(site);
    }
    renderList();
  }
}

function onInput(event) {
  if (event.target.id === 'search') {
    state.query = event.target.value;
    renderList();
  }
}

function onKeydown(event) {
  if (event.key === '/' && document.activeElement?.id !== 'search') {
    event.preventDefault();
    $('#search')?.focus();
  }
}

function openManager(query = '') {
  const url = chrome.runtime.getURL(`ui/manager.html${query}`);
  chrome.tabs.create({ url });
  window.close();
}

bootstrap().catch((error) => renderFatal(error.message));
