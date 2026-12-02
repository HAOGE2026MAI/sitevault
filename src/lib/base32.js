// Base32 (RFC 4648) helpers, ported from KeePassXC's src/core/Base32.cpp.
// The sanitizer intentionally matches KeePassXC: 0 -> O, 1 -> L, 8 -> B,
// every other non-alphabet character is dropped, then padding is added.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export class Base32Error extends Error {
  constructor(message, code = 'INVALID_BASE32') {
    super(message);
    this.name = 'Base32Error';
    this.code = code;
  }
}

export function addBase32Padding(value) {
  const text = String(value ?? '');
  const remainder = text.length % 8;
  switch (remainder) {
    case 0:
      return text;
    case 2:
      return `${text}======`;
    case 4:
      return `${text}====`;
    case 5:
      return `${text}===`;
    case 7:
      return `${text}=`;
    default:
      // Lengths 1/3/6 cannot form valid base32; leave them so decode() rejects.
      return text;
  }
}

export function sanitizeBase32(input) {
  const source = String(input ?? '');
  let output = '';
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '0') {
      output += 'O';
    } else if (ch === '1') {
      output += 'L';
    } else if (ch === '8') {
      output += 'B';
    } else if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '2' && ch <= '7')) {
      output += ch;
    }
  }
  return addBase32Padding(output.toUpperCase());
}

export function base32Decode(input) {
  const sanitized = sanitizeBase32(input);
  const text = sanitized.replace(/=+$/, '');
  if (!text) {
    throw new Base32Error('密钥为空', 'EMPTY_BASE32');
  }
  const remainder = text.length % 8;
  if (remainder === 1 || remainder === 3 || remainder === 6) {
    throw new Base32Error('Base32 密钥长度不合法', 'INVALID_BASE32_LENGTH');
  }

  const out = new Uint8Array(Math.floor((text.length * 5) / 8));
  let outIndex = 0;
  let buffer = 0;
  let bits = 0;

  for (let i = 0; i < text.length; i += 1) {
    const value = ALPHABET.indexOf(text[i]);
    if (value === -1) {
      throw new Base32Error(`Base32 密钥包含非法字符: ${text[i]}`, 'INVALID_BASE32_CHAR');
    }
    buffer = (buffer << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out[outIndex] = (buffer >>> bits) & 0xff;
      outIndex += 1;
    }
  }
  return out;
}

export function base32Encode(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let output = '';
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < view.length; i += 1) {
    buffer = (buffer << 8) | view[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += ALPHABET[(buffer >>> bits) & 0x1f];
    }
  }
  if (bits > 0) {
    output += ALPHABET[(buffer << (5 - bits)) & 0x1f];
  }
  return addBase32Padding(output);
}

export function stripBase32Padding(value) {
  return String(value ?? '').replace(/=+$/g, '');
}
