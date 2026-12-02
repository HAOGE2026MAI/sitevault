// Cryptographically secure password generator.

const SETS = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.?/',
};

const AMBIGUOUS = new Set('Il1|O0o`\'"');

function randomInt(max) {
  if (max <= 0) {
    return 0;
  }
  const limit = Math.floor(0x100000000 / max) * max;
  const buffer = new Uint32Array(1);
  do {
    crypto.getRandomValues(buffer);
  } while (buffer[0] >= limit);
  return buffer[0] % max;
}

function randomChar(pool) {
  return pool[randomInt(pool.length)];
}

function filterAmbiguous(pool) {
  return Array.from(pool)
    .filter((ch) => !AMBIGUOUS.has(ch))
    .join('');
}

export function generatePassword(options = {}) {
  const {
    length = 20,
    lower = true,
    upper = true,
    digits = true,
    symbols = true,
    avoidAmbiguous = false,
  } = options;

  const selected = [];
  if (lower) selected.push(SETS.lower);
  if (upper) selected.push(SETS.upper);
  if (digits) selected.push(SETS.digits);
  if (symbols) selected.push(SETS.symbols);
  if (selected.length === 0) selected.push(SETS.lower);

  const pools = selected
    .map((pool) => (avoidAmbiguous ? filterAmbiguous(pool) : pool))
    .filter((pool) => pool.length > 0);

  const requested = Math.round(Number(length)) || 20;
  const size = Math.max(1, requested);
  const chars = pools.map((pool) => randomChar(pool));
  const combined = pools.join('');
  while (chars.length < size) {
    chars.push(randomChar(combined));
  }

  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function passwordStrength(password) {
  const text = String(password || '');
  if (!text) {
    return { bits: 0, percent: 0, label: '空' };
  }
  let pool = 0;
  if (/[a-z]/.test(text)) pool += 26;
  if (/[A-Z]/.test(text)) pool += 26;
  if (/[0-9]/.test(text)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(text)) pool += 32;
  const bits = Math.round(text.length * Math.log2(Math.max(1, pool)));
  const percent = Math.max(5, Math.min(100, Math.round((bits / 100) * 100)));
  let label = '弱';
  if (bits >= 100) label = '极强';
  else if (bits >= 75) label = '强';
  else if (bits >= 50) label = '中等';
  return { bits, percent, label };
}
