import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

import { sanitizeBase32, base32Decode, base32Encode, stripBase32Padding } from '../src/lib/base32.js';
import {
  parseSettings,
  generateTotp,
  settingsToUri,
  getAlgorithmByName,
  totpWindow,
  describeSettings,
} from '../src/lib/totp.js';

// Vectors from KeePassXC tests/TestTotp.cpp (which are also RFC 6238 vectors).
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

test('base32 sanitizer matches KeePassXC quirks', () => {
  assert.equal(sanitizeBase32('jbsw y3dp ehpk 3pxp'), 'JBSWY3DPEHPK3PXP');
  // 0 -> O, 1 -> L, 8 -> B
  assert.equal(stripBase32Padding(sanitizeBase32('0182')), 'OLB2');
  // padding is added to a multiple of 8
  assert.equal(sanitizeBase32('JBSWY3DPEHPK3PXP').length, 16);
  assert.equal(sanitizeBase32('JBSWY3DP').length, 8);
  assert.throws(() => base32Decode(''), /密钥为空/);
});

test('base32 decode/encode round-trips arbitrary bytes', () => {
  const bytes = new Uint8Array([0, 1, 2, 3, 250, 251, 252, 253, 254, 255]);
  const encoded = base32Encode(bytes);
  const decoded = base32Decode(encoded);
  assert.deepEqual(Array.from(decoded), Array.from(bytes));
  assert.equal(stripBase32Padding(base32Encode(new TextEncoder().encode('12345678901234567890'))), RFC_SECRET);
});

test('base32 rejects invalid lengths', () => {
  assert.throws(() => base32Decode('A'), /长度/);
  assert.throws(() => base32Decode('ABC'), /长度/);
});

test('parseSettings: otpauth URI', () => {
  const uri =
    'otpauth://totp/ACME%20Co:john@example.com?secret=HXDMVJECJJWSRB3HWIZR4IFUGFTMXBOZ&issuer=ACME%20Co&algorithm=SHA512&digits=6&period=30';
  const settings = parseSettings(uri);
  assert.ok(settings);
  assert.equal(settings.format, 'OTPURL');
  assert.equal(settings.key, 'HXDMVJECJJWSRB3HWIZR4IFUGFTMXBOZ');
  assert.equal(settings.digits, 6);
  assert.equal(settings.step, 30);
  assert.equal(settings.algorithm, 'SHA512');
});

test('parseSettings: period is clamped to 24h', () => {
  const settings = parseSettings(
    'otpauth://totp/ACME:john?secret=HXDMVJECJJWSRB3HWIZR4IFUGFTMXBOZ&period=90000'
  );
  assert.equal(settings.step, 86400);
});

test('parseSettings: KeeOtp query string', () => {
  const settings = parseSettings('key=HXDMVJECJJWSRBY%3d&step=25&size=8&otpHashMode=Sha256');
  assert.ok(settings);
  assert.equal(settings.format, 'KEEOTP');
  assert.equal(settings.key, 'HXDMVJECJJWSRBY=');
  assert.equal(settings.digits, 8);
  assert.equal(settings.step, 25);
  assert.equal(settings.algorithm, 'SHA256');
});

test('parseSettings: legacy and bare secret', () => {
  const legacy = parseSettings('30;8', 'gezdgnbvgy3tqojqgezdgnbvgy3tqojq');
  assert.ok(legacy);
  assert.equal(legacy.format, 'LEGACY');
  assert.equal(legacy.digits, 8);
  assert.equal(legacy.step, 30);

  const bare = parseSettings('', 'gezdgnbvgy3tqojqgezdgnbvgy3tqojq');
  assert.ok(bare);
  assert.equal(bare.digits, 6);
  assert.equal(bare.step, 30);
  assert.equal(bare.encoder.shortName, '');
});

test('parseSettings: empty input returns null', () => {
  assert.equal(parseSettings('', ''), null);
  assert.equal(parseSettings('30;8', ''), null);
});

test('RFC 6238 / KeePassXC TOTP vectors', async () => {
  const settings = parseSettings('', RFC_SECRET);

  const six = { ...settings, digits: 6 };
  assert.equal(await generateTotp(six, 1234567890), '005924');
  assert.equal(await generateTotp(six, 1111111109), '081804');

  const eight = { ...settings, digits: 8 };
  assert.equal(await generateTotp(eight, 1111111111), '14050471');
  assert.equal(await generateTotp(eight, 2000000000), '69279037');
});

test('Steam encoder vectors from KeePassXC test suite', async () => {
  const steam = parseSettings('30;S', '63BEDWCQZKTQWPESARIERL5DTTQFCJTK');
  assert.ok(steam);
  assert.equal(steam.encoder.shortName, 'S');
  assert.equal(steam.digits, 5);
  assert.equal(await generateTotp(steam, 1511200518), 'FR8RV');
  assert.equal(await generateTotp(steam, 1511200714), '9P3VP');

  const uri =
    'otpauth://totp/test:test@example.com?secret=63BEDWCQZKTQWPESARIERL5DTTQFCJTK&issuer=Valve&algorithm=SHA1&digits=5&period=30&encoder=steam';
  const fromUri = parseSettings(uri);
  assert.equal(await generateTotp(fromUri, 1511200518), 'FR8RV');
});

test('SHA-1/256/512 match an independent node:crypto implementation', async () => {
  const secretBytes = Buffer.from('12345678901234567890', 'ascii');
  const secretBase32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

  function reference(time, digits, hash, step = 30) {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(time / step)));
    const digest = createHmac(hash, secretBytes).update(counter).digest();
    const offset = digest[digest.length - 1] & 0xf;
    const binary =
      (((digest[offset] & 0x7f) << 24) |
        ((digest[offset + 1] & 0xff) << 16) |
        ((digest[offset + 2] & 0xff) << 8) |
        (digest[offset + 3] & 0xff)) >>>
      0;
    return String(binary % 10 ** digits).padStart(digits, '0');
  }

  for (const [algorithm, hash] of [
    ['SHA1', 'sha1'],
    ['SHA256', 'sha256'],
    ['SHA512', 'sha512'],
  ]) {
    const settings = parseSettings(
      `otpauth://totp/test?secret=${secretBase32}&algorithm=${algorithm}&digits=8&period=30`
    );
    for (const time of [59, 1111111109, 1234567890, 2000000000]) {
      assert.equal(await generateTotp(settings, time), reference(time, 8, hash), `${algorithm} @ ${time}`);
    }
  }
});

test('settingsToUri round-trips through parseSettings', () => {
  const settings = parseSettings('', 'JBSWY3DPEHPK3PXP');
  settings.digits = 8;
  settings.step = 60;
  settings.algorithm = 'SHA256';
  settings.encoder = { ...settings.encoder, name: 'steam', shortName: 'S' };
  const uri = settingsToUri(settings, { issuer: 'ACME Co', account: 'john@example.com' });
  assert.match(uri, /^otpauth:\/\/totp\//);
  assert.match(uri, /secret=JBSWY3DPEHPK3PXP/);
  assert.match(uri, /digits=8/);
  assert.match(uri, /period=60/);
  assert.match(uri, /algorithm=SHA256/);
  assert.match(uri, /encoder=steam/);

  const parsed = parseSettings(uri);
  assert.equal(parsed.digits, 8);
  assert.equal(parsed.step, 60);
  assert.equal(parsed.algorithm, 'SHA256');
  assert.equal(parsed.encoder.shortName, 'S');
  assert.equal(parsed.key, 'JBSWY3DPEHPK3PXP');
});

test('algorithm aliases and window helpers', () => {
  assert.equal(getAlgorithmByName('HMAC-SHA-512'), 'SHA512');
  assert.equal(getAlgorithmByName('sha256'), 'SHA256');
  assert.equal(getAlgorithmByName('nonsense'), 'SHA1');
  const window = totpWindow(30, 30_000_000);
  assert.equal(window.remaining, 30);
  assert.equal(window.counter, 1000);
  const mid = totpWindow(30, 45000);
  assert.equal(Math.round(mid.remaining), 15);
  assert.equal(describeSettings(parseSettings('', RFC_SECRET)), '6 位 · 30 秒 · SHA-1');
});

test('invalid secrets produce a helpful error', async () => {
  const settings = parseSettings('', 'JBSWY3DP');
  await assert.rejects(() => generateTotp({ ...settings, digits: 0 }), /位数/);
  await assert.rejects(() => generateTotp(parseSettings('', '')), /未配置|密钥/);
});
