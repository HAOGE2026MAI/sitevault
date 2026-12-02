import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createDatabase,
  loadDatabase,
  serializeDatabase,
  listEntries,
  createEntry,
  updateEntry,
  deleteEntry,
  importDatabase,
  importDrafts,
  exportJson,
  vaultStats,
  entryToDto,
  databaseName,
  renameDatabase,
  entryHistory,
  restoreEntryHistory,
  groupPathOf,
} from '../src/lib/vault.js';
import { parseSettings } from '../src/lib/totp.js';
import { parseCsv, csvToEntries, entriesToCsvRows, toCsv } from '../src/lib/csv.js';
import { generatePassword, passwordStrength } from '../src/lib/password.js';
import { sanitizeLogoDataUrl } from '../src/lib/images.js';
import { siteKeyOf, normalizeUrlInput, matchingEntries } from '../src/lib/sites.js';

const PASSWORD = 'test-password-123';

function otpEntry(overrides = {}) {
  return {
    title: 'octocat',
    username: 'octocat@example.com',
    password: 's3cret!',
    url: 'https://github.com/login',
    notes: '工作账号',
    email: 'octo.personal@example.com',
    phone: '+86 000 0000 0000',
    recovery: ['AAAA-1111', 'BBBB-2222'].join(String.fromCharCode(10)),
    category: 'dev',
    icon: 'data:image/png;base64,iVBORw0KGgo=',
    otp: {
      raw: 'otpauth://totp/GitHub:octocat?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&period=30&digits=6',
      settings: parseSettings('otpauth://totp/GitHub:octocat?secret=JBSWY3DPEHPK3PXP&issuer=GitHub'),
    },
    ...overrides,
  };
}

test('KDBX round-trip preserves entries, 2FA secrets and unicode', async () => {
  const db = createDatabase({ name: '测试钥匣', password: PASSWORD });
  assert.equal(databaseName(db), '测试钥匣');

  const first = createEntry(db, otpEntry());
  createEntry(db, {
    title: 'octocat-alt',
    username: 'octo@example.com',
    password: 'another',
    url: 'https://github.com',
    otp: null,
  });

  const bytes = await serializeDatabase(db);
  const loaded = await loadDatabase(bytes, PASSWORD);
  const entries = listEntries(loaded);

  assert.equal(entries.length, 2);
  assert.equal(entries[0].title, 'octocat');
  assert.equal(entries[0].password, 's3cret!');
  assert.equal(entries[0].url, 'https://github.com/login');
  assert.equal(entries[0].notes, '工作账号');
  assert.equal(entries[0].email, 'octo.personal@example.com');
  assert.equal(entries[0].phone, '+86 000 0000 0000');
  assert.equal(entries[0].recovery, ['AAAA-1111', 'BBBB-2222'].join(String.fromCharCode(10)));
  assert.equal(entries[0].category, 'dev');
  assert.equal(entries[0].icon, 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(entries[0].site, 'github.com');
  assert.ok(entries[0].otp);
  assert.equal(entries[0].otp.settings.key, 'JBSWY3DPEHPK3PXP');
  assert.match(entries[0].otp.uri, /^otpauth:\/\/totp\//);

  const stats = vaultStats(entries);
  assert.equal(stats.entries, 2);
  assert.equal(stats.sites, 1);
  assert.equal(stats.withTotp, 1);
  assert.ok(first.id);

  // Wrong password must not open the vault.
  await assert.rejects(() => loadDatabase(bytes, 'wrong-password'), (error) => error.code === 'InvalidKey');
});

test('update, history and recycle bin deletion', async () => {
  const db = createDatabase({ name: 'ops', password: PASSWORD });
  const created = createEntry(db, otpEntry());
  const updated = updateEntry(db, { ...created, username: 'new-user', password: 'new-pass' });
  assert.equal(updated.username, 'new-user');
  assert.equal(updated.password, 'new-pass');
  assert.equal(updated.otp.settings.key, 'JBSWY3DPEHPK3PXP');

  const entry = db.getDefaultGroup().entries[0];
  assert.ok(entry.history.length >= 1, 'editing an entry records history');

  assert.equal(deleteEntry(db, created.id), true);
  assert.equal(listEntries(db).length, 0);
  const recycleBin = db.getGroup(db.meta.recycleBinUuid);
  assert.ok(recycleBin);
  assert.equal(recycleBin.entries.length, 1, 'deleted entry is moved to the recycle bin');

  assert.equal(deleteEntry(db, created.id), false);
});

test('empty 2FA removal clears both otp and legacy fields', async () => {
  const db = createDatabase({ name: 'legacy', password: PASSWORD });
  const entry = db.createEntry(db.getDefaultGroup());
  entry.fields.set('Title', 'legacy-2fa');
  entry.fields.set('TOTP Seed', 'JBSWY3DPEHPK3PXP');
  entry.fields.set('TOTP Settings', '30;6');

  const dto = entryToDto(entry);
  assert.ok(dto.otp);
  assert.equal(dto.otp.source, 'legacy');
  assert.equal(dto.otp.settings.digits, 6);

  const saved = updateEntry(db, { ...dto, otp: null });
  assert.equal(saved.otp, null);
  const raw = db.getDefaultGroup().entries[0];
  assert.equal(raw.fields.has('TOTP Seed'), false);
  assert.equal(raw.fields.has('TOTP Settings'), false);
});

test('merge import deduplicates and keeps group structure', async () => {
  const target = createDatabase({ name: 'target', password: PASSWORD });
  createEntry(target, otpEntry());

  const source = createDatabase({ name: 'source', password: PASSWORD });
  createEntry(source, otpEntry()); // duplicate
  const group = source.createGroup(source.getDefaultGroup(), 'Work');
  const imported = source.createEntry(group);
  imported.fields.set('Title', 'gitlab');
  imported.fields.set('UserName', 'dev');
  imported.fields.set('Password', 'pw');
  imported.fields.set('URL', 'https://gitlab.com');

  const result = importDatabase(target, source);
  assert.equal(result.imported, 1);
  assert.equal(result.skipped, 1);

  const entries = listEntries(target);
  assert.equal(entries.length, 2);
  const gitlab = entries.find((entry) => entry.title === 'gitlab');
  assert.deepEqual(gitlab.groupPath, ['Work']);

  const reloaded = await loadDatabase(await serializeDatabase(target), PASSWORD);
  assert.equal(listEntries(reloaded).length, 2);
  const gitlabEntry = reloaded.getDefaultGroup().groups.find((g) => g.name === 'Work').entries[0];
  assert.equal(groupPathOf(gitlabEntry).join('/'), 'Work');
  const importedPassword = gitlabEntry.fields.get('Password');
  assert.equal(typeof importedPassword === 'string' ? importedPassword : importedPassword.getText(), 'pw');
});

test('CSV import/export round-trip (KeePassXC format)', () => {
  const text = [
    'Group,Title,Username,Password,URL,Notes,TOTP,Icon,Last Modified,Created,Email,Phone,Recovery Codes,Category',
    'Work,GitHub,octocat,"pa,ss""word""",https://github.com,"line1 line2",otpauth://totp/x?secret=JBSWY3DPEHPK3PXP,0,,,octo@example.com,+86 000 0000 0000,AAAA-1111;BBBB-2222,dev',
    'Personal,Mail,me@example.com,secret,https://mail.example.com,,,0,,,,',
  ].join(String.fromCharCode(13, 10));

  const rows = parseCsv(text);
  assert.equal(rows.length, 3);
  const { entries, source } = csvToEntries(rows);
  assert.equal(source, 'KeePassXC');
  assert.equal(entries.length, 2);
  assert.equal(entries[0].password, 'pa,ss"word"');
  assert.match(entries[0].notes, /line1 line2/);
  assert.match(entries[0].otp, /^otpauth:\/\//);
  assert.equal(entries[0].email, 'octo@example.com');
  assert.equal(entries[0].phone, '+86 000 0000 0000');
  assert.equal(entries[0].recovery, 'AAAA-1111;BBBB-2222');
  assert.equal(entries[0].category, 'dev');

  const csv = toCsv(entriesToCsvRows([
    {
      group: 'Work',
      title: 'GitHub',
      username: 'octocat',
      password: 'pa,ss',
      url: 'https://github.com',
      notes: 'note',
      email: 'octo@example.com',
      phone: '+86 000 0000 0000',
      recovery: 'AAAA-1111;BBBB-2222',
      category: 'dev',
      otp: { uri: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP' },
      createdAt: '2024-01-01T00:00:00.000Z',
      updatedAt: '2024-01-02T00:00:00.000Z',
    },
  ]));
  const reparsed = parseCsv(csv);
  assert.equal(reparsed[1][3], 'pa,ss');
  assert.deepEqual(reparsed[0].slice(-4), ['Email', 'Phone', 'Recovery Codes', 'Category']);
  assert.equal(reparsed[1].at(-4), 'octo@example.com');
  assert.equal(reparsed[1].at(-3), '+86 000 0000 0000');
  assert.equal(reparsed[1].at(-2), 'AAAA-1111;BBBB-2222');
  assert.equal(reparsed[1].at(-1), 'dev');
});

test('CSV drafts can be imported into a vault', async () => {
  const db = createDatabase({ name: 'csv', password: PASSWORD });
  const { entries } = csvToEntries(
    parseCsv(
      'Group,Title,Username,Password,URL,Notes,TOTP\n'
      + 'Work,GitLab,dev,pw,https://gitlab.com,,JBSWY3DPEHPK3PXP'
    )
  );
  const result = importDrafts(db, entries);
  assert.equal(result.imported, 1);
  const [entry] = listEntries(db);
  assert.equal(entry.site, 'gitlab.com');
  assert.ok(entry.otp);
  assert.equal(entry.otp.settings.key, 'JBSWY3DPEHPK3PXP');
});

test('exportJson contains plaintext entries and otpauth URIs', async () => {
  const db = createDatabase({ name: 'json', password: PASSWORD });
  createEntry(db, otpEntry());
  const parsed = JSON.parse(exportJson(db));
  assert.equal(parsed.format, 'sitevault-json');
  assert.equal(parsed.entries.length, 1);
  assert.equal(parsed.entries[0].password, 's3cret!');
  assert.match(parsed.entries[0].otp, /^otpauth:\/\//);
});

test('site grouping: registrable domains, urls and tab matching', () => {
  assert.equal(normalizeUrlInput('github.com/login'), 'https://github.com/login');
  assert.equal(siteKeyOf('https://login.github.com/session'), 'github.com');
  assert.equal(siteKeyOf('https://foo.github.io/page'), 'foo.github.io');
  assert.equal(siteKeyOf('http://localhost:8080'), 'localhost');
  assert.equal(siteKeyOf(''), '');

  const entries = [
    { id: '1', url: 'https://github.com/login' },
    { id: '2', url: 'https://login.github.com/' },
    { id: '3', url: 'https://gitlab.com/' },
  ];
  const match = matchingEntries(entries, 'https://github.com/settings');
  assert.deepEqual(match.exact.map((e) => e.id), ['1']);
  assert.deepEqual(match.sameSite.map((e) => e.id), ['2']);
});

test('password generator honours options', () => {
  const password = generatePassword({ length: 32, symbols: false, avoidAmbiguous: true });
  assert.equal(password.length, 32);
  assert.match(password, /^[A-Za-z0-9]+$/);
  assert.doesNotMatch(password, /[Il1O0o]/);
  const symbols = generatePassword({ length: 16 });
  assert.match(symbols, /[!@#$%^&*()\-_=+[\]{};:,.?/]/);
  assert.ok(passwordStrength(password).bits > 100);
});

test('vault can be renamed after creation and keeps the name across reloads', async () => {
  const db = createDatabase({ name: '初始名称', password: PASSWORD });
  createEntry(db, otpEntry());

  assert.equal(renameDatabase(db, '  改名后的钥匣  '), '改名后的钥匣', 'trims whitespace');
  assert.equal(databaseName(db), '改名后的钥匣');
  assert.throws(() => renameDatabase(db, '   '), /不能为空/);
  assert.equal(databaseName(db), '改名后的钥匣', 'failed rename leaves the old name');

  assert.equal(renameDatabase(db, 'x'.repeat(120)).length, 60, 'name is capped at 60 chars');

  const reloaded = await loadDatabase(await serializeDatabase(db), PASSWORD);
  assert.equal(databaseName(reloaded), 'x'.repeat(60));
  assert.equal(listEntries(reloaded).length, 1, 'entries survive a rename');
});

test('entry history records versions and restores old values', async () => {
  const db = createDatabase({ name: 'history', password: PASSWORD });
  const created = createEntry(db, otpEntry());
  assert.equal(entryHistory(db, created.id).length, 0, 'no history right after create');

  updateEntry(db, { ...created, password: 'second-pass' });
  updateEntry(db, { ...created, password: 'third-pass' });
  const history = entryHistory(db, created.id);
  assert.equal(history.length, 2);
  assert.equal(history[0].password, 'second-pass', 'newest first');
  assert.equal(history[1].password, 's3cret!');

  // restore the original password
  const restored = restoreEntryHistory(db, { id: created.id, historyIndex: 0 });
  assert.equal(restored.password, 's3cret!');
  // the overwritten state is itself preserved in history
  const afterRestore = entryHistory(db, created.id);
  assert.equal(afterRestore.length, 3);
  assert.equal(afterRestore[0].password, 'third-pass', 'undo of an undo is possible');

  // persistence: history survives save + reload
  const reloaded = await loadDatabase(await serializeDatabase(db), PASSWORD);
  assert.equal(entryHistory(reloaded, created.id).length, 3);

  assert.throws(() => restoreEntryHistory(db, { id: created.id, historyIndex: 99 }), /找不到/);
});

test('logo data URLs are restricted to raster images', () => {
  assert.equal(sanitizeLogoDataUrl('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
  assert.equal(sanitizeLogoDataUrl('data:image/webp;base64,AAAA'), 'data:image/webp;base64,AAAA');
  assert.equal(sanitizeLogoDataUrl('data:image/svg+xml;base64,AAAA'), '', 'svg is rejected');
  assert.equal(sanitizeLogoDataUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeLogoDataUrl(''), '');
});
