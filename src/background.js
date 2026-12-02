// Service worker: owns the unlocked KDBX vault and exposes a small message API
// to the popup, manager page and (indirectly) the autofill content script.

import {
  createDatabase,
  loadDatabase,
  serializeDatabase,
  changeMasterPassword,
  databaseName,
  renameDatabase,
  entryHistory,
  restoreEntryHistory,
  listEntries,
  createEntry,
  updateEntry,
  deleteEntry,
  importDatabase,
  importDrafts,
  exportJson,
  vaultStats,
  entryToDto,
  findEntryById,
} from './lib/vault.js';
import { base64ToBytes, bytesToBase64 } from './lib/bytes.js';
import { BACKUP_FILENAME, loadBackupHandle, clearBackupHandle } from './lib/backup-store.js';
import { generateTotp } from './lib/totp.js';
import { csvToEntries, entriesToCsvRows, parseCsv, toCsv } from './lib/csv.js';
import {
  SITE_PRESETS,
  DEFAULT_CATEGORIES,
  normalizeCategories,
  safeCategoryId,
  sanitizeCategoryColor,
} from './lib/presets.js';
import { hostOf, normalizeUrlInput, siteKeyOf } from './lib/sites.js';
import { sanitizeLogoDataUrl } from './lib/images.js';

const KEY_VAULT = 'sv:vault';
const KEY_META = 'sv:meta';
const KEY_SETTINGS = 'sv:settings';
const KEY_PRESETS = 'sv:presets';
const SESSION_PASSWORD = 'sv:password';
const SESSION_ACTIVITY = 'sv:activity';
const AUTOLOCK_ALARM = 'sv:autolock';

const DEFAULT_SETTINGS = {
  autoLockMinutes: 10,
  clipboardClearSeconds: 20,
  hideCodes: false,
  codeMode: 'ondemand',
  theme: 'system',
  showFavicons: true,
  viewMode: 'cards',
};

const state = {
  db: null,
  password: null,
  activity: Date.now(),
  lastActivityWrite: 0,
};

class AppError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AppError';
    this.code = code;
  }
}

function ok(data = {}) {
  return { ok: true, ...data };
}

function fail(error) {
  const code = error?.code || 'ERROR';
  const message = error?.message || '操作失败，请重试';
  return { ok: false, error: { code, message } };
}

async function getSettings() {
  const stored = await chrome.storage.local.get(KEY_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...(stored[KEY_SETTINGS] || {}) };
}

async function saveSettings(patch) {
  const settings = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ [KEY_SETTINGS]: settings });
  return settings;
}

async function getStoredVault() {
  const stored = await chrome.storage.local.get([KEY_VAULT, KEY_META]);
  return { base64: stored[KEY_VAULT] || '', meta: stored[KEY_META] || null };
}

async function buildMeta(db, bytesLength) {
  const entries = listEntries(db);
  return {
    name: databaseName(db),
    ...vaultStats(entries),
    updatedAt: new Date().toISOString(),
    size: bytesLength || null,
  };
}

async function persist(db) {
  const bytes = await serializeDatabase(db);
  const meta = await buildMeta(db, bytes.length);
  await chrome.storage.local.set({ [KEY_VAULT]: bytesToBase64(bytes), [KEY_META]: meta });
  if ((await getSettings()).backupAuto !== false) {
    writeExternalBackup().catch(() => {});
  }
  return meta;
}

function touch() {
  state.activity = Date.now();
  if (state.activity - state.lastActivityWrite < 5000) {
    return;
  }
  state.lastActivityWrite = state.activity;
  chrome.storage.session.set({ [SESSION_ACTIVITY]: state.activity }).catch(() => {});
}

async function lock() {
  const wasUnlocked = Boolean(state.db || state.password);
  state.db = null;
  state.password = null;
  await chrome.storage.session.remove([SESSION_PASSWORD, SESSION_ACTIVITY]);
  if (wasUnlocked) {
    chrome.runtime.sendMessage({ type: 'event/locked' }).catch(() => {});
  }
}

async function checkAutoLock() {
  const settings = await getSettings();
  if (!settings.autoLockMinutes) {
    return;
  }
  const stored = await chrome.storage.session.get([SESSION_PASSWORD, SESSION_ACTIVITY]);
  if (!stored[SESSION_PASSWORD]) {
    if (state.db) {
      await lock();
    }
    return;
  }
  const last = stored[SESSION_ACTIVITY] || state.activity;
  if (Date.now() - last >= settings.autoLockMinutes * 60 * 1000) {
    await lock();
  }
}

async function ensureLoaded() {
  if (state.db) {
    return state.db;
  }
  const session = await chrome.storage.session.get(SESSION_PASSWORD);
  const password = session[SESSION_PASSWORD];
  if (!password) {
    throw new AppError('LOCKED', '保险库已锁定，请先解锁');
  }
  const { base64 } = await getStoredVault();
  if (!base64) {
    throw new AppError('NO_VAULT', '还没有创建保险库');
  }
  try {
    state.db = await loadDatabase(base64ToBytes(base64), password);
    state.password = password;
  } catch (error) {
    await lock();
    throw normalizeLoadError(error);
  }
  return state.db;
}

async function requireUnlocked() {
  await checkAutoLock();
  const db = await ensureLoaded();
  touch();
  return db;
}

async function status() {
  await checkAutoLock();
  const { base64, meta } = await getStoredVault();
  const session = await chrome.storage.session.get(SESSION_PASSWORD);
  return {
    exists: Boolean(base64),
    unlocked: Boolean(state.db || session[SESSION_PASSWORD]),
    meta,
    settings: await getSettings(),
  };
}

function normalizeLoadError(error) {
  if (error?.code === 'InvalidKey') {
    return new AppError('INVALID_PASSWORD', '主密码错误');
  }
  if (error?.code === 'FileCorrupt' || error?.code === 'BadSignature') {
    return new AppError('CORRUPT_VAULT', '文件已损坏或不是有效的 KDBX 数据库');
  }
  return error;
}

async function createVault({ password, name }) {
  const { base64 } = await getStoredVault();
  if (base64) {
    throw new AppError('ALREADY_EXISTS', '保险库已存在');
  }
  if (!String(password || '').length) {
    throw new AppError('EMPTY_PASSWORD', '主密码不能为空');
  }
  const db = createDatabase({ name: name || '我的钥匣', password });
  const meta = await persist(db);
  state.db = db;
  state.password = password;
  touch();
  await chrome.storage.session.set({ [SESSION_PASSWORD]: password, [SESSION_ACTIVITY]: state.activity });
  return { meta };
}

async function unlockVault({ password }) {
  const { base64 } = await getStoredVault();
  if (!base64) {
    throw new AppError('NO_VAULT', '还没有创建保险库');
  }
  let db;
  try {
    db = await loadDatabase(base64ToBytes(base64), password || '');
  } catch (error) {
    throw normalizeLoadError(error);
  }
  state.db = db;
  state.password = password;
  touch();
  await chrome.storage.session.set({ [SESSION_PASSWORD]: password, [SESSION_ACTIVITY]: state.activity });
  return { meta: await buildMeta(db) };
}

async function changePassword({ current, next }) {
  const db = await requireUnlocked();
  if (String(current || '') !== String(state.password || '')) {
    throw new AppError('INVALID_PASSWORD', '当前主密码不正确');
  }
  if (!String(next || '').length) {
    throw new AppError('EMPTY_PASSWORD', '新主密码不能为空');
  }
  changeMasterPassword(db, next);
  const meta = await persist(db);
  state.password = next;
  touch();
  await chrome.storage.session.set({ [SESSION_PASSWORD]: next, [SESSION_ACTIVITY]: state.activity });
  return { meta };
}

async function renameVault({ name }) {
  const db = await requireUnlocked();
  const applied = renameDatabase(db, name);
  const meta = await persist(db);
  return { name: applied, meta };
}

async function listVaultEntries() {
  const db = await requireUnlocked();
  const entries = listEntries(db);
  const stored = await getStoredVault();
  return { entries, meta: stored.meta || (await buildMeta(db)), settings: await getSettings() };
}

async function saveEntry({ entry }) {
  if (!entry || typeof entry !== 'object') {
    throw new AppError('INVALID_ENTRY', '账号数据无效');
  }
  const db = await requireUnlocked();
  const saved = entry.id ? updateEntry(db, entry) : createEntry(db, entry);
  const meta = await persist(db);
  return { entry: saved, meta };
}

async function removeEntry({ id }) {
  const db = await requireUnlocked();
  if (!deleteEntry(db, id)) {
    throw new AppError('NOT_FOUND', '账号不存在');
  }
  return { meta: await persist(db) };
}

async function importKdbx({ dataBase64, password, mode }) {
  if (!dataBase64) {
    throw new AppError('INVALID_IMPORT', '没有读取到文件内容');
  }
  const bytes = base64ToBytes(dataBase64);
  if (mode === 'replace' || !(await getStoredVault()).base64) {
    let importedDb;
    try {
      importedDb = await loadDatabase(bytes, password || '');
    } catch (error) {
      throw normalizeLoadError(error);
    }
    const meta = await buildMeta(importedDb, bytes.length);
    await chrome.storage.local.set({ [KEY_VAULT]: dataBase64, [KEY_META]: meta });
    state.db = importedDb;
    state.password = password || '';
    touch();
    await chrome.storage.session.set({
      [SESSION_PASSWORD]: password || '',
      [SESSION_ACTIVITY]: state.activity,
    });
    return { mode: 'replace', meta };
  }

  const target = await requireUnlocked();
  let source;
  try {
    source = await loadDatabase(bytes, password || '');
  } catch (error) {
    throw normalizeLoadError(error);
  }
  const result = importDatabase(target, source);
  const meta = await persist(target);
  return { mode: 'merge', ...result, meta };
}

async function importCsv({ text }) {
  const db = await requireUnlocked();
  const { entries, skipped, source } = csvToEntries(parseCsv(text));
  if (entries.length === 0) {
    throw new AppError('EMPTY_IMPORT', '没有在 CSV 中找到可导入的账号');
  }
  const result = importDrafts(db, entries);
  const meta = await persist(db);
  return { ...result, skipped, source, meta };
}

async function exportKdbx() {
  await requireUnlocked();
  const { base64 } = await getStoredVault();
  return { dataBase64: base64, filename: `sitevault-${dateStamp()}.kdbx` };
}

async function exportCsv() {
  const db = await requireUnlocked();
  const entries = listEntries(db);
  const text = toCsv(entriesToCsvRows(entries));
  return { text, filename: `sitevault-${dateStamp()}.csv`, count: entries.length };
}

async function exportJsonFile() {
  const db = await requireUnlocked();
  return { text: exportJson(db), filename: `sitevault-${dateStamp()}.json`, count: listEntries(db).length };
}

function dateStamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
}

async function runAutofill({ tabId, entryId }) {
  if (!Number.isInteger(tabId)) {
    throw new AppError('NO_TAB', '没有可填充的页面');
  }
  const db = await requireUnlocked();
  const entry = findEntryById(db, entryId);
  if (!entry) {
    throw new AppError('NOT_FOUND', '账号不存在');
  }
  const dto = entryToDto(entry);
  let totp = null;
  if (dto.otp?.settings) {
    try {
      totp = await generateTotp(dto.otp.settings);
    } catch {
      totp = null;
    }
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content/autofill.js'] });
    const result = await chrome.tabs.sendMessage(tabId, {
      type: 'sv:fill',
      data: { username: dto.username, password: dto.password, totp },
    });
    return { result: result || null };
  } catch (error) {
    throw new AppError('NO_ACCESS', '无法在此页面填充（系统页面、PDF 或受保护页面不支持）');
  }
}

async function resetVault() {
  state.db = null;
  state.password = null;
  await chrome.storage.local.remove([KEY_VAULT, KEY_META, KEY_SETTINGS, KEY_PRESETS]);
  await clearBackupHandle();
  await chrome.storage.session.remove([SESSION_PASSWORD, SESSION_ACTIVITY]);
  return {};
}



/* ---------------- user-managed preset catalog ---------------- */

async function getPresetStore() {
  const stored = await chrome.storage.local.get(KEY_PRESETS);
  const value = stored[KEY_PRESETS] || {};
  return {
    custom: Array.isArray(value.custom) ? value.custom : [],
    overrides: value.overrides && typeof value.overrides === 'object' ? value.overrides : {},
    categories: normalizeCategories(value.categories || DEFAULT_CATEGORIES),
  };
}

async function savePresetStore(store) {
  await chrome.storage.local.set({ [KEY_PRESETS]: store });
  return store;
}

function validatePresetName(name) {
  const clean = String(name || '').trim();
  if (!clean) {
    throw new AppError('INVALID_PRESET', '网站名称不能为空');
  }
  return clean.slice(0, 40);
}

function validatePresetCategory(category, store) {
  return store.categories.some((item) => item.id === category) ? category : 'other';
}

function validatePresetLogo(logo) {
  const raw = String(logo || '');
  if (!raw) {
    return '';
  }
  const clean = sanitizeLogoDataUrl(raw);
  if (!clean) {
    throw new AppError('INVALID_PRESET', '图标图片格式不支持或过大');
  }
  return clean;
}

async function savePreset(payload) {
  const store = await getPresetStore();
  const name = validatePresetName(payload.name);
  const category = validatePresetCategory(payload.category, store);
  const id = String(payload.id || '');
  const existing = id
    ? id.startsWith('custom:')
      ? store.custom.find((item) => item.id === id)
      : store.overrides[id]
    : null;
  const logo =
    payload.logo === undefined ? String(existing?.logo || '') : validatePresetLogo(payload.logo);

  if (!id || id.startsWith('custom:')) {
    const url = normalizeUrlInput(payload.url || '');
    if (!url) {
      throw new AppError('INVALID_PRESET', '自定义网址不能为空');
    }
    const finalId = id || `custom:${crypto.randomUUID()}`;
    const preset = {
      id: finalId,
      name,
      url,
      domain: siteKeyOf(url) || hostOf(url),
      category,
      logo,
    };
    const index = store.custom.findIndex((item) => item.id === finalId);
    if (index >= 0) {
      store.custom[index] = preset;
    } else {
      store.custom.push(preset);
    }
  } else {
    // Built-in presets can be renamed / recategorized but keep their identity.
    if (!SITE_PRESETS.some((preset) => preset.id === id)) {
      throw new AppError('INVALID_PRESET', '内置网站不存在');
    }
    const url = normalizeUrlInput(payload.url || '');
    if (!url) {
      throw new AppError('INVALID_PRESET', '网址不能为空');
    }
    store.overrides = {
      ...store.overrides,
      [id]: { name, category, url, domain: siteKeyOf(url) || hostOf(url), logo },
    };
  }

  return { store: await savePresetStore(store) };
}

async function deletePreset({ id }) {
  const store = await getPresetStore();
  const target = String(id || '');
  if (target.startsWith('custom:')) {
    store.custom = store.custom.filter((item) => item.id !== target);
  } else {
    // Deleting a built-in override restores the catalog default.
    const overrides = { ...store.overrides };
    delete overrides[target];
    store.overrides = overrides;
  }
  return { store: await savePresetStore(store) };
}


async function saveCategory(payload) {
  const store = await getPresetStore();
  let id = String(payload.id || '').trim();
  const label = String(payload.label || '').trim();
  const color = sanitizeCategoryColor(payload.color) || '#64748b';
  if (!label) {
    throw new AppError('INVALID_CATEGORY', '类别名称不能为空');
  }
  if (!id) {
    id = `cat_${crypto.randomUUID()}`;
  }
  if (!safeCategoryId(id)) {
    throw new AppError('INVALID_CATEGORY', '类别标识不合法');
  }
  if (id === 'all') {
    throw new AppError('INVALID_CATEGORY', '“全部”不能修改');
  }
  const index = store.categories.findIndex((item) => item.id === id);
  const entry = { id, label: label.slice(0, 20), color };
  if (index >= 0) {
    store.categories[index] = entry;
  } else {
    store.categories.push(entry);
  }
  store.categories = normalizeCategories(store.categories);
  return { store: await savePresetStore(store) };
}

async function deleteCategory({ id }) {
  const store = await getPresetStore();
  const target = String(id || '');
  if (target === 'other') {
    throw new AppError('INVALID_CATEGORY', '“其他”不能删除');
  }
  store.categories = store.categories.filter((item) => item.id !== target);
  store.categories = normalizeCategories(store.categories);
  const count = fallbackCategoryUsage(target, store);
  return { store: await savePresetStore(store), count };
}

function fallbackCategoryUsage(target, store) {
  let count = 0;
  for (const preset of store.custom) {
    if (preset.category === target) {
      preset.category = 'other';
      count += 1;
    }
  }
  for (const [id, patch] of Object.entries(store.overrides)) {
    if (patch?.category === target) {
      store.overrides[id] = { ...patch, category: 'other' };
      count += 1;
    }
  }
  // Built-in presets that relied on the deleted category move to "other" too.
  for (const preset of SITE_PRESETS) {
    if (preset.category !== target || store.overrides[preset.id]) {
      continue;
    }
    store.overrides[preset.id] = {
      name: preset.name,
      category: 'other',
      url: preset.url,
      domain: preset.domain,
    };
    count += 1;
  }
  return count;
}

/* ---------------- external backup (outside the extension storage) ---------------- */

async function writeExternalBackup() {
  const handle = await loadBackupHandle();
  if (!handle) {
    return { skipped: true, reason: 'no-dir' };
  }
  const { base64 } = await getStoredVault();
  if (!base64) {
    return { skipped: true, reason: 'no-vault' };
  }
  // Permission is granted from the manager page when the folder is chosen;
  // a service worker cannot show a prompt, so a lost grant means re-pick.
  const permission = await handle.queryPermission({ mode: 'readwrite' }).catch(() => 'denied');
  if (permission !== 'granted') {
    return { skipped: true, reason: 'no-permission' };
  }
  // Exactly one backup file, overwritten on every save.
  const fileHandle = await handle.getFileHandle(BACKUP_FILENAME, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(base64ToBytes(base64));
  await writable.close();
  return { written: BACKUP_FILENAME };
}

const handlers = {
  'vault.status': () => status(),
  'vault.create': (payload) => createVault(payload),
  'vault.unlock': (payload) => unlockVault(payload),
  'vault.lock': async () => {
    await lock();
    return {};
  },
  'vault.touch': async () => {
    await requireUnlocked();
    return {};
  },
  'vault.changePassword': (payload) => changePassword(payload),
  'vault.rename': (payload) => renameVault(payload),
  'vault.reset': () => resetVault(),
  'entries.list': () => listVaultEntries(),
  'entries.save': (payload) => saveEntry(payload),
  'entries.delete': (payload) => removeEntry(payload),
  'entries.importKdbx': (payload) => importKdbx(payload),
  'entries.importCsv': (payload) => importCsv(payload),
  'entries.exportKdbx': () => exportKdbx(),
  'entries.exportCsv': () => exportCsv(),
  'entries.exportJson': () => exportJsonFile(),
  'settings.get': async () => ({ settings: await getSettings() }),
  'presets.get': async () => ({ store: await getPresetStore() }),
  'presets.save': (payload) => savePreset(payload),
  'presets.delete': (payload) => deletePreset(payload),
  'categories.save': (payload) => saveCategory(payload),
  'categories.delete': (payload) => deleteCategory(payload),
  'entries.history': async (payload) => {
    const db = await requireUnlocked();
    return { history: entryHistory(db, payload.id) };
  },
  'entries.restoreHistory': async (payload) => {
    const db = await requireUnlocked();
    const entry = restoreEntryHistory(db, payload);
    const meta = await persist(db);
    touch();
    await writeExternalBackup();
    return { entry, meta };
  },
  'backup.now': async () => ({ result: await writeExternalBackup() }),
  'backup.status': async () => {
    const handle = await loadBackupHandle();
    if (!handle) {
      return { configured: false };
    }
    const permission = await handle.queryPermission({ mode: 'readwrite' }).catch(() => 'denied');
    return { configured: true, folderName: handle.name, permission };
  },
  'backup.clear': async () => {
    await clearBackupHandle();
    return { cleared: true };
  },
  'settings.update': async (payload) => ({ settings: await saveSettings(payload.settings || {}) }),
  'autofill.run': (payload) => runAutofill(payload),
};

function isExtensionPage(sender) {
  return Boolean(sender?.url?.startsWith(chrome.runtime.getURL('')));
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const type = message?.type;
  const handler = handlers[type];
  if (!handler) {
    return false;
  }
  if (!isExtensionPage(sender)) {
    // Content scripts run in page context and must never read vault secrets.
    sendResponse(fail(new AppError('FORBIDDEN', '无权访问保险库')));
    return false;
  }
  Promise.resolve()
    .then(() => handler(message || {}, sender))
    .then((data) => sendResponse(ok(data)))
    .catch((error) => sendResponse(fail(error)));
  return true;
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === AUTOLOCK_ALARM) {
    checkAutoLock().catch(() => {});
  }
});

async function ensureAlarm() {
  try {
    const existing = await chrome.alarms.get(AUTOLOCK_ALARM);
    if (!existing) {
      chrome.alarms.create(AUTOLOCK_ALARM, { periodInMinutes: 1 });
    }
  } catch {
    chrome.alarms.create(AUTOLOCK_ALARM, { periodInMinutes: 1 });
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await ensureAlarm();
  const stored = await chrome.storage.local.get(KEY_SETTINGS);
  if (!stored[KEY_SETTINGS]) {
    await chrome.storage.local.set({ [KEY_SETTINGS]: DEFAULT_SETTINGS });
  }
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  checkAutoLock().catch(() => {});
});

ensureAlarm();
