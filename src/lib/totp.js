// TOTP/HOTP code generation, ported from KeePassXC's src/core/Totp.cpp.
// Supports the three storage formats KeePassXC understands:
//   - otpauth:// URIs (KeePassXC's default, attribute "otp")
//   - KeeOtp query strings (attribute "key=...&step=...&size=...")
//   - legacy "TOTP Settings" ("30;6" or "30;S" for Steam)

import { sanitizeBase32, stripBase32Padding, base32Decode } from './base32.js';

export const DEFAULT_STEP = 30;
export const DEFAULT_DIGITS = 6;
export const STEAM_DIGITS = 5;

export const ALGORITHMS = ['SHA1', 'SHA256', 'SHA512'];

const WEBCRYPTO_ALGORITHMS = {
  SHA1: 'SHA-1',
  SHA256: 'SHA-256',
  SHA512: 'SHA-512',
};

export const ENCODERS = {
  default: {
    name: '',
    shortName: '',
    alphabet: '0123456789',
    defaultDigits: DEFAULT_DIGITS,
    defaultStep: DEFAULT_STEP,
    reverse: false,
  },
  steam: {
    name: 'steam',
    shortName: 'S',
    alphabet: '23456789BCDFGHJKMNPQRTVWXY',
    defaultDigits: STEAM_DIGITS,
    defaultStep: DEFAULT_STEP,
    reverse: true,
  },
};

export class TotpError extends Error {
  constructor(message, code = 'INVALID_TOTP') {
    super(message);
    this.name = 'TotpError';
    this.code = code;
  }
}

export function getEncoderByName(name) {
  const key = String(name ?? '').trim().toLowerCase();
  return key === 'steam' ? ENCODERS.steam : ENCODERS.default;
}

export function getEncoderByShortName(shortName) {
  return String(shortName ?? '').toUpperCase() === 'S' ? ENCODERS.steam : ENCODERS.default;
}

export function getAlgorithmByName(name) {
  const upper = String(name ?? '').toUpperCase().replace(/[-_\s]/g, '');
  if (upper === 'SHA512' || upper === 'HMACSHA512') {
    return 'SHA512';
  }
  if (upper === 'SHA256' || upper === 'HMACSHA256') {
    return 'SHA256';
  }
  return 'SHA1';
}

export function algorithmLabel(algorithm) {
  return algorithm === 'SHA512' ? 'SHA-512' : algorithm === 'SHA256' ? 'SHA-256' : 'SHA-1';
}

function toUInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? '').trim(), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Parse a TOTP configuration. Mirrors Totp::parseSettings().
 * @param {string} rawSettings otpauth URI, KeeOtp query string or legacy "step;digits"
 * @param {string} key Base32 secret, used when rawSettings does not include one
 */
export function parseSettings(rawSettings, key = '') {
  const raw = String(rawSettings ?? '').trim();
  const baseKey = String(key ?? '').trim();
  if (!raw && !baseKey) {
    return null;
  }

  const settings = {
    format: 'LEGACY',
    encoder: ENCODERS.default,
    algorithm: 'SHA1',
    key: baseKey,
    digits: DEFAULT_DIGITS,
    step: DEFAULT_STEP,
  };

  let parsedUrl = null;
  if (raw) {
    try {
      parsedUrl = new URL(raw);
    } catch {
      parsedUrl = null;
    }
  }

  if (parsedUrl && parsedUrl.protocol === 'otpauth:') {
    const query = parsedUrl.searchParams;
    settings.format = 'OTPURL';
    if (query.has('secret')) {
      settings.key = query.get('secret') || '';
    }
    if (query.has('digits')) {
      settings.digits = toUInt(query.get('digits'), settings.digits);
    }
    if (query.has('period')) {
      settings.step = toUInt(query.get('period'), settings.step);
    }
    if (query.has('encoder')) {
      settings.encoder = getEncoderByName(query.get('encoder'));
    }
    if (query.has('algorithm')) {
      settings.algorithm = getAlgorithmByName(query.get('algorithm'));
    }
  } else if (raw.includes('=')) {
    let query = null;
    try {
      query = new URLSearchParams(raw);
    } catch {
      query = null;
    }
    if (query && query.has('key')) {
      // KeeOtp plugin compatibility.
      settings.format = 'KEEOTP';
      settings.key = query.get('key') || '';
      if (query.has('size')) {
        settings.digits = toUInt(query.get('size'), settings.digits);
      }
      if (query.has('step')) {
        settings.step = toUInt(query.get('step'), settings.step);
      }
      if (query.has('otpHashMode')) {
        settings.algorithm = getAlgorithmByName(query.get('otpHashMode'));
      }
    } else if (baseKey) {
      settings.format = 'LEGACY';
    }
  } else {
    if (!baseKey) {
      return null;
    }
    settings.format = 'LEGACY';
    const vars = raw.split(';');
    if (vars.length >= 2) {
      if (vars[1].trim().toUpperCase() === 'S') {
        settings.encoder = ENCODERS.steam;
        settings.digits = STEAM_DIGITS;
      } else {
        settings.step = toUInt(vars[0], settings.step);
        settings.digits = toUInt(vars[1], settings.digits);
      }
    }
  }

  if (!settings.key) {
    return null;
  }

  settings.digits = clamp(settings.digits, 1, 10);
  settings.step = clamp(settings.step, 1, 86400);
  return settings;
}

export function hasCustomSettings(settings) {
  if (!settings) {
    return false;
  }
  return (
    settings.format !== 'OTPURL' ||
    settings.encoder.shortName !== '' ||
    settings.digits !== DEFAULT_DIGITS ||
    settings.step !== DEFAULT_STEP ||
    settings.algorithm !== 'SHA1'
  );
}

export function validateSettings(settings) {
  if (!settings) {
    throw new TotpError('未配置验证码', 'NO_SETTINGS');
  }
  if (!stripBase32Padding(sanitizeBase32(settings.key))) {
    throw new TotpError('2FA 密钥为空', 'EMPTY_SECRET');
  }
  if (!Number.isFinite(settings.digits) || settings.digits < 1 || settings.digits > 10) {
    throw new TotpError('验证码位数必须在 1-10 之间', 'INVALID_DIGITS');
  }
  if (!Number.isFinite(settings.step) || settings.step < 1) {
    throw new TotpError('验证码周期必须大于 0', 'INVALID_STEP');
  }
  return true;
}

function counterBytes(counter) {
  const bytes = new Uint8Array(8);
  // Counter fits in 53 bits of a JS number for any realistic timestamp.
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  bytes[0] = (high >>> 24) & 0xff;
  bytes[1] = (high >>> 16) & 0xff;
  bytes[2] = (high >>> 8) & 0xff;
  bytes[3] = high & 0xff;
  bytes[4] = (low >>> 24) & 0xff;
  bytes[5] = (low >>> 16) & 0xff;
  bytes[6] = (low >>> 8) & 0xff;
  bytes[7] = low & 0xff;
  return bytes;
}

/**
 * Generate the current code. Mirrors Totp::generateTotp() including the
 * Steam encoder's reversed alphabet.
 * @param {object} settings parsed settings
 * @param {number} timeSeconds unix time in seconds (defaults to now)
 * @param {Crypto} [cryptoImpl] injectable for tests
 */
export async function generateTotp(settings, timeSeconds = Date.now() / 1000, cryptoImpl = globalThis.crypto) {
  validateSettings(settings);
  const encoder = settings.encoder || ENCODERS.default;
  const secret = base32Decode(settings.key);
  const algorithm = WEBCRYPTO_ALGORITHMS[settings.algorithm] || 'SHA-1';
  const key = await cryptoImpl.subtle.importKey(
    'raw',
    secret,
    { name: 'HMAC', hash: algorithm },
    false,
    ['sign']
  );
  const counter = Math.floor(timeSeconds / settings.step);
  const digest = new Uint8Array(await cryptoImpl.subtle.sign('HMAC', key, counterBytes(counter)));

  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    (((digest[offset] & 0x7f) << 24) |
      ((digest[offset + 1] & 0xff) << 16) |
      ((digest[offset + 2] & 0xff) << 8) |
      (digest[offset + 3] & 0xff)) >>>
    0;

  const alphabet = encoder.alphabet;
  let password = binary % alphabet.length ** settings.digits;
  const chars = new Array(settings.digits).fill(alphabet[0]);

  if (encoder.reverse) {
    for (let pos = 0; pos < settings.digits; pos += 1) {
      chars[pos] = alphabet[password % alphabet.length];
      password = Math.floor(password / alphabet.length);
    }
  } else {
    for (let pos = settings.digits - 1; pos >= 0; pos -= 1) {
      chars[pos] = alphabet[password % alphabet.length];
      password = Math.floor(password / alphabet.length);
    }
  }
  return chars.join('');
}

/** Milliseconds/seconds left in the current TOTP window. */
export function totpWindow(step = DEFAULT_STEP, nowMs = Date.now()) {
  const seconds = nowMs / 1000;
  const elapsed = seconds % step;
  const remaining = step - elapsed;
  return {
    counter: Math.floor(seconds / step),
    remaining,
    progress: elapsed / step,
  };
}

export function groupCode(code) {
  const text = String(code ?? '');
  if (text.length === 6) {
    return `${text.slice(0, 3)} ${text.slice(3)}`;
  }
  if (text.length === 8) {
    return `${text.slice(0, 4)} ${text.slice(4)}`;
  }
  return text;
}

/** Build an otpauth:// URI compatible with KeePassXC and common authenticators. */
export function settingsToUri(settings, { issuer = '', account = '' } = {}) {
  const cleanIssuer = String(issuer || '').trim();
  const cleanAccount = String(account || '').trim();
  const labelName = cleanIssuer || cleanAccount || 'Account';
  // Keep the label's separator literal, like common authenticator apps do.
  const label = cleanAccount
    ? `${encodeURIComponent(labelName)}:${encodeURIComponent(cleanAccount)}`
    : encodeURIComponent(labelName);
  const params = [];
  params.push(`secret=${encodeURIComponent(stripBase32Padding(sanitizeBase32(settings.key)))}`);
  params.push(`period=${settings.step}`);
  params.push(`digits=${settings.digits}`);
  if (settings.algorithm && settings.algorithm !== 'SHA1') {
    params.push(`algorithm=${settings.algorithm}`);
  }
  if (settings.encoder && settings.encoder.shortName === 'S') {
    params.push('encoder=steam');
  }
  if (cleanIssuer) {
    params.push(`issuer=${encodeURIComponent(cleanIssuer)}`);
  }
  return `otpauth://totp/${label}?${params.join('&')}`;
}

export function isOtpAuthUri(value) {
  return /^otpauth:\/\//i.test(String(value ?? '').trim());
}

/** Human readable summary used in the editor (e.g. "6 位 · 30 秒 · SHA-1"). */
export function describeSettings(settings) {
  if (!settings) {
    return '未设置';
  }
  const encoder = settings.encoder?.shortName === 'S' ? 'Steam · ' : '';
  return `${encoder}${settings.digits} 位 · ${settings.step} 秒 · ${algorithmLabel(settings.algorithm)}`;
}
