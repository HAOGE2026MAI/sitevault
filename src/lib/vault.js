// KDBX 4 vault operations. The on-disk format is KeePass 2.x (KDBX 4), so the
// resulting file can be opened directly by KeePassXC (and vice versa).

import kdbxweb from 'kdbxweb';
import { argon2d, argon2i, argon2id } from 'hash-wasm';
import {
  parseSettings,
  settingsToUri,
  isOtpAuthUri,
  getAlgorithmByName,
  DEFAULT_DIGITS,
  DEFAULT_STEP,
} from './totp.js';
import { sanitizeBase32, stripBase32Padding } from './base32.js';
import { normalizeUrlInput, siteKeyOf } from './sites.js';
import { sanitizeLogoDataUrl } from './images.js';

const ARGON2_MEMORY_BYTES = 64 * 1024 * 1024;
const ARGON2_ITERATIONS = 3;
const ARGON2_PARALLELISM = 2;

const OTP_FIELD = 'otp';
const EMAIL_FIELD = 'SV Email';
const PHONE_FIELD = 'SV Phone';
const RECOVERY_FIELD = 'SV Recovery';
const CATEGORY_FIELD = 'SV Category';
const ICON_FIELD = 'SV Icon';
function normalizeCategory(value) {
  // Category ids are safe class-name tokens; the catalog decides which ones exist.
  const text = String(value || '').trim();
  return /^[A-Za-z0-9_-]{1,40}$/.test(text) ? text : '';
}
const LEGACY_OTP_FIELDS = [
  'TimeOtp-Secret-Base32',
  'TimeOtp-Algorithm',
  'TimeOtp-Length',
  'TimeOtp-Period',
  'TOTP Seed',
  'TOTP Settings',
];

let cryptoReady = false;

export function initCrypto() {
  if (cryptoReady) {
    return;
  }
  kdbxweb.CryptoEngine.setArgon2Impl(async (password, salt, memoryKiB, iterations, length, parallelism, type) => {
    const fn = type === 1 ? argon2i : type === 2 ? argon2id : argon2d;
    const result = await fn({
      password: new Uint8Array(password),
      salt: new Uint8Array(salt),
      iterations,
      memorySize: memoryKiB,
      parallelism,
      hashLength: length,
      outputType: 'binary',
    });
    return result.buffer;
  });
  cryptoReady = true;
}

export function createDatabase({ name = '钥匣', password }) {
  initCrypto();
  const credentials = new kdbxweb.Credentials(kdbxweb.ProtectedValue.fromString(password));
  const db = kdbxweb.Kdbx.create(credentials, name || '钥匣');
  db.header.setKdf(kdbxweb.Consts.KdfId.Argon2id);
  const params = db.header.kdfParameters;
  params.set('M', kdbxweb.VarDictionary.ValueType.UInt64, new kdbxweb.Int64(ARGON2_MEMORY_BYTES));
  params.set('I', kdbxweb.VarDictionary.ValueType.UInt64, new kdbxweb.Int64(ARGON2_ITERATIONS));
  params.set('P', kdbxweb.VarDictionary.ValueType.UInt32, ARGON2_PARALLELISM);
  db.header.dataCipherUuid = new kdbxweb.KdbxUuid(kdbxweb.Consts.CipherId.Aes);
  db.meta.name = name || '钥匣';
  db.meta.recycleBinEnabled = true;
  db.meta.historyMaxItems = 25;
  db.meta.historyMaxSize = 32 * 1024 * 1024;
  return db;
}

export async function loadDatabase(buffer, password) {
  initCrypto();
  const credentials = new kdbxweb.Credentials(kdbxweb.ProtectedValue.fromString(password));
  const data =
    buffer instanceof Uint8Array
      ? buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
      : buffer;
  return kdbxweb.Kdbx.load(data, credentials);
}

export async function serializeDatabase(db) {
  const data = await db.save();
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

export function changeMasterPassword(db, password) {
  db.credentials = new kdbxweb.Credentials(kdbxweb.ProtectedValue.fromString(password));
}

export function databaseName(db) {
  return db.meta?.name || '钥匣';
}

/** Rename the KDBX database (stored in the DB header metadata). */
export function renameDatabase(db, name) {
  const clean = String(name ?? '').trim();
  if (!clean) {
    throw new Error('保险库名称不能为空');
  }
  db.meta.name = clean.slice(0, 60);
  return db.meta.name;
}

function readField(entry, name) {
  const value = entry.fields.get(name);
  if (value === undefined || value === null) {
    return '';
  }
  return typeof value === 'string' ? value : value.getText();
}

function hasField(entry, name) {
  const value = entry.fields.get(name);
  if (value === undefined || value === null) {
    return false;
  }
  return typeof value === 'string' ? value.length > 0 : value.getText().length > 0;
}

function writeField(entry, name, value, protect = false) {
  const text = value === undefined || value === null ? '' : String(value);
  if (!text) {
    entry.fields.delete(name);
    return;
  }
  entry.fields.set(name, protect ? kdbxweb.ProtectedValue.fromString(text) : text);
}

export function groupPathOf(entry) {
  const path = [];
  let group = entry.parentGroup;
  while (group && group.parentGroup) {
    path.unshift(group.name);
    group = group.parentGroup;
  }
  return path;
}

function isRecycleBinGroup(db, group) {
  const recycleUuid = db.meta?.recycleBinUuid;
  if (!recycleUuid || !group || !group.uuid) {
    return false;
  }
  return group.uuid.equals(recycleUuid);
}

function walkGroups(db, group, visit) {
  if (isRecycleBinGroup(db, group)) {
    return;
  }
  for (const entry of group.entries) {
    visit(entry, group);
  }
  for (const child of group.groups) {
    walkGroups(db, child, visit);
  }
}

export function allEntries(db) {
  const entries = [];
  walkGroups(db, db.getDefaultGroup(), (entry) => entries.push(entry));
  return entries;
}

export function findEntryById(db, id) {
  let found = null;
  walkGroups(db, db.getDefaultGroup(), (entry) => {
    if (!found && entry.uuid.id === id) {
      found = entry;
    }
  });
  return found;
}

function readOtp(entry) {
  const raw = readField(entry, OTP_FIELD);
  if (raw) {
    const settings = parseSettings(raw);
    if (settings) {
      return { raw, settings, source: 'uri' };
    }
  }

  const keepass2Secret = readField(entry, 'TimeOtp-Secret-Base32');
  if (keepass2Secret) {
    const settings = parseSettings('', keepass2Secret);
    if (settings) {
      const algorithm = readField(entry, 'TimeOtp-Algorithm');
      const length = readField(entry, 'TimeOtp-Length');
      const period = readField(entry, 'TimeOtp-Period');
      if (algorithm) {
        settings.algorithm = getAlgorithmByName(algorithm);
      }
      if (length) {
        const digits = Number.parseInt(length, 10);
        if (Number.isFinite(digits)) {
          settings.digits = Math.min(10, Math.max(1, digits));
        }
      }
      if (period) {
        const step = Number.parseInt(period, 10);
        if (Number.isFinite(step)) {
          settings.step = Math.min(86400, Math.max(1, step));
        }
      }
      return { raw: null, settings, source: 'keepass2' };
    }
  }

  const legacySeed = readField(entry, 'TOTP Seed');
  if (legacySeed) {
    const settings = parseSettings(readField(entry, 'TOTP Settings'), legacySeed);
    if (settings) {
      return { raw: null, settings, source: 'legacy' };
    }
  }
  return null;
}

export function entryToDto(entry) {
  const groupPath = groupPathOf(entry);
  const url = readField(entry, 'URL');
  const dto = {
    id: entry.uuid.id,
    title: readField(entry, 'Title'),
    username: readField(entry, 'UserName'),
    password: readField(entry, 'Password'),
    url,
    notes: readField(entry, 'Notes'),
    email: readField(entry, EMAIL_FIELD),
    phone: readField(entry, PHONE_FIELD),
    recovery: readField(entry, RECOVERY_FIELD),
    category: normalizeCategory(readField(entry, CATEGORY_FIELD)),
    icon: sanitizeLogoDataUrl(readField(entry, ICON_FIELD)),
    group: groupPath.join('/'),
    groupPath,
    site: siteKeyOf(url) || (groupPath.length ? groupPath.join('/') : ''),
    otp: readOtp(entry),
    hasPassword: hasField(entry, 'Password'),
    createdAt: entry.times?.creationTime ? entry.times.creationTime.toISOString() : null,
    updatedAt: entry.times?.lastModTime ? entry.times.lastModTime.toISOString() : null,
  };
  if (dto.otp && dto.otp.settings) {
    dto.otp.uri = resolveOtpUri(dto);
  }
  return dto;
}

export function listEntries(db) {
  return allEntries(db).map(entryToDto);
}

function normalizedSecret(settings) {
  return stripBase32Padding(sanitizeBase32(settings?.key || '')).toUpperCase();
}

function sameOtpSettings(a, b) {
  if (!a || !b) {
    return false;
  }
  return (
    normalizedSecret(a) === normalizedSecret(b) &&
    a.digits === b.digits &&
    a.step === b.step &&
    a.algorithm === b.algorithm &&
    (a.encoder?.shortName || '') === (b.encoder?.shortName || '')
  );
}

function fingerprintOfDto(dto) {
  return [dto.title, dto.username, dto.password, dto.url, normalizedSecret(dto.otp?.settings)]
    .map((part) => String(part ?? ''))
    .join('\u0001');
}

function fingerprintOfEntry(entry) {
  const dto = entryToDto(entry);
  return fingerprintOfDto(dto);
}

function resolveOtpUri(dto) {
  const settings = dto.otp?.settings;
  if (!settings || !normalizedSecret(settings)) {
    return '';
  }
  const raw = dto.otp?.raw && isOtpAuthUri(dto.otp.raw) ? String(dto.otp.raw) : '';
  if (raw) {
    const parsed = parseSettings(raw);
    if (parsed && sameOtpSettings(parsed, settings)) {
      return raw;
    }
  }
  const issuer = dto.site || siteKeyOf(dto.url) || dto.title || '钥匣';
  const account = dto.username || dto.title || '';
  return settingsToUri(settings, { issuer, account });
}

function applyDto(entry, dto) {
  const title = String(dto.title || '').trim() || siteKeyOf(dto.url) || '未命名';
  const url = normalizeUrlInput(dto.url);

  writeField(entry, 'Title', title);
  writeField(entry, 'UserName', dto.username || '');
  writeField(entry, 'Password', dto.password || '', true);
  writeField(entry, 'URL', url);
  writeField(entry, 'Notes', dto.notes || '');
  writeField(entry, EMAIL_FIELD, dto.email || '');
  writeField(entry, PHONE_FIELD, dto.phone || '');
  writeField(entry, RECOVERY_FIELD, dto.recovery || '', true);
  writeField(entry, CATEGORY_FIELD, normalizeCategory(dto.category));
  writeField(entry, ICON_FIELD, sanitizeLogoDataUrl(dto.icon));

  const otpUri = resolveOtpUri({ ...dto, url });
  writeField(entry, OTP_FIELD, otpUri, true);
  for (const legacyField of LEGACY_OTP_FIELDS) {
    entry.fields.delete(legacyField);
  }
  entry.times.update();
}

export function createEntry(db, dto) {
  const entry = db.createEntry(db.getDefaultGroup());
  applyDto(entry, dto);
  return entryToDto(entry);
}

export function updateEntry(db, dto) {
  const entry = findEntryById(db, dto.id);
  if (!entry) {
    throw new Error('账号不存在或已被删除');
  }
  const before = fingerprintOfDto(entryToDto(entry));
  const after = fingerprintOfDto({
    ...dto,
    otp: { settings: dto.otp?.settings },
  });
  if (before !== after) {
    entry.pushHistory();
  }
  applyDto(entry, dto);
  return entryToDto(entry);
}


/** List the saved history snapshots of an entry, newest first. */
export function entryHistory(db, id) {
  const entry = findEntryById(db, id);
  if (!entry) {
    throw new Error('账号不存在或已被删除');
  }
  return entry.history
    .map((snapshot, index) => ({ snapshot, index }))
    .reverse()
    .map(({ snapshot, index }) => {
      const dto = entryToDto(snapshot);
      return { ...dto, id: entry.uuid.id, historyIndex: index };
    });
}

/** Restore an entry to one of its history snapshots (current state is snapshotted first). */
export function restoreEntryHistory(db, { id, historyIndex }) {
  const entry = findEntryById(db, id);
  if (!entry) {
    throw new Error('账号不存在或已被删除');
  }
  const snapshot = entry.history[historyIndex];
  if (!snapshot) {
    throw new Error('找不到这条历史记录');
  }
  // Snapshot the current (possibly wrong) state, then copy the old values back.
  entry.pushHistory();
  entry.fields = new Map();
  for (const [name, value] of snapshot.fields) {
    if (value instanceof kdbxweb.ProtectedValue) {
      entry.fields.set(name, value.clone());
    } else {
      entry.fields.set(name, value);
    }
  }
  entry.times.update();
  return entryToDto(entry);
}

export function deleteEntry(db, id) {
  const entry = findEntryById(db, id);
  if (!entry) {
    return false;
  }
  db.remove(entry);
  return true;
}

function ensureGroupPath(db, path) {
  let group = db.getDefaultGroup();
  for (const name of path || []) {
    const clean = String(name || '').trim();
    if (!clean) {
      continue;
    }
    let next = group.groups.find((child) => child.name === clean);
    if (!next) {
      next = db.createGroup(group, clean);
    }
    group = next;
  }
  return group;
}

/**
 * Merge every entry from sourceDb into targetDb, recreating group structure.
 * Duplicates are detected by title/username/password/URL/2FA secret.
 */
export function importDatabase(targetDb, sourceDb) {
  const seen = new Set(allEntries(targetDb).map(fingerprintOfEntry));
  let imported = 0;
  let skipped = 0;

  for (const entry of allEntries(sourceDb)) {
    const fingerprint = fingerprintOfEntry(entry);
    if (seen.has(fingerprint)) {
      skipped += 1;
      continue;
    }
    const group = ensureGroupPath(targetDb, groupPathOf(entry));
    targetDb.importEntry(entry, group, sourceDb);
    seen.add(fingerprint);
    imported += 1;
  }
  return { imported, skipped };
}

export function importDrafts(db, drafts) {
  let imported = 0;
  for (const draft of drafts) {
    const path = draft.group ? String(draft.group).split('/').filter(Boolean) : [];
    const group = ensureGroupPath(db, path);
    const entry = db.createEntry(group);
    const otpRaw = String(draft.otp || '').trim();
    let otp = null;
    if (otpRaw) {
      const settings = parseSettings(otpRaw, otpRaw);
      if (settings) {
        otp = { raw: isOtpAuthUri(otpRaw) ? otpRaw : null, settings };
      }
    }
    applyDto(entry, {
      title: draft.title,
      username: draft.username,
      password: draft.password,
      url: draft.url,
      notes: draft.notes,
      email: draft.email,
      phone: draft.phone,
      recovery: draft.recovery,
      category: draft.category,
      icon: sanitizeLogoDataUrl(draft.icon),
      site: siteKeyOf(draft.url),
      otp,
    });
    imported += 1;
  }
  return { imported };
}

export function exportJson(db) {
  return JSON.stringify(
    {
      format: 'sitevault-json',
      version: 1,
      exportedAt: new Date().toISOString(),
      name: databaseName(db),
      entries: listEntries(db).map((entry) => ({
        title: entry.title,
        username: entry.username,
        password: entry.password,
        url: entry.url,
        notes: entry.notes,
        email: entry.email,
        phone: entry.phone,
        recovery: entry.recovery,
        category: entry.category,
        icon: entry.icon,
        group: entry.group,
        otp: entry.otp ? resolveOtpUri(entry) : '',
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      })),
    },
    null,
    2
  );
}

export function vaultStats(entries) {
  const sites = new Set(entries.map((entry) => entry.site || '未分类'));
  return {
    entries: entries.length,
    sites: sites.size,
    withTotp: entries.filter((entry) => entry.otp && normalizedSecret(entry.otp.settings)).length,
  };
}

export { DEFAULT_DIGITS, DEFAULT_STEP };
