import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const EXT = path.resolve('dist');
const SHOTS = path.resolve('docs/screenshots');
const OUT = path.resolve('tests/output');
const QR_FIXTURE = path.resolve('tests/fixtures/otp-qr.png');
const LOGO_FIXTURE = path.resolve('tests/fixtures/logo.png');
let MASTER = 'e2e-password-123';

await mkdir(SHOTS, { recursive: true });
await mkdir(OUT, { recursive: true });

const userDataDir = await mkdtemp(path.join(os.tmpdir(), 'sitevault-e2e-'));
const errors = [];

const context = await chromium.launchPersistentContext(userDataDir, {
  channel: 'msedge',
  headless: false,
  viewport: { width: 1440, height: 900 },
  acceptDownloads: true,
  args: [
    `--disable-extensions-except=${EXT}`,
    `--load-extension=${EXT}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=msEdgeFirstRunExperience,msImplicitSignin',
  ],
});

context.on('weberror', (event) => {
  errors.push(`page error: ${event.error()}`);
});

let worker = context.serviceWorkers()[0];
if (!worker) {
  worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
}
const extensionId = new URL(worker.url()).host;
console.log(`extension id: ${extensionId}`);

const page = await context.newPage();
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') {
    errors.push(`console: ${message.text()}`);
  }
});

async function waitToast(fragment, timeout = 20000) {
  await page.waitForFunction(
    (text) => (document.querySelector('#toast')?.textContent || '').includes(text),
    fragment,
    { timeout }
  );
}

async function downloadFile(selector, target) {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 20000 }),
    page.click(selector),
  ]);
  await download.saveAs(target);
  return target;
}

try {
  /* ---------------- create vault ---------------- */
  await page.goto(`chrome-extension://${extensionId}/ui/manager.html`);
  await page.waitForSelector('#setup-form', { timeout: 20000 });
  await page.fill('#setup-form input[name="name"]', 'E2E 钥匣');

  // No length / charset restrictions: a 2-character master password is accepted.
  MASTER = 'pw';
  await page.fill('#setup-form input[name="password"]', MASTER);
  await page.fill('#setup-form input[name="confirm"]', MASTER);
  await page.click('#setup-form button[type="submit"]');
  await page.waitForSelector('#app:not([hidden])', { timeout: 30000 });
  // Brand is exactly 钥匣: no SiteVault suffix in the header or extension name.
  assert.equal((await page.textContent('.appbar .brand-text')).trim(), '钥匣');
  const manifestName = JSON.parse(await readFile(path.join(EXT, 'manifest.json'), 'utf8')).name;
  assert.equal(manifestName, '钥匣');
  console.log('vault created with a 2-character master password');

  /* ---------------- create entry ---------------- */
  await page.click('#content-head [data-act="new-entry"]');
  await page.waitForSelector('#preset-grid');
  await page.waitForTimeout(800);
  const avatarStats = await page.evaluate(() => {
    const imgs = [...document.querySelectorAll('.preset-card .avatar img')];
    return {
      total: imgs.length,
      loaded: imgs.filter((img) => img.complete && img.naturalWidth > 0).length,
      sample: imgs[0]?.src || '',
    };
  });
  assert.ok(avatarStats.total > 0, 'presets render logo avatars');
  assert.equal(avatarStats.loaded, avatarStats.total, 'bundled preset logos load');
  assert.match(avatarStats.sample || '', /assets\/logos\//, 'built-ins use bundled logo assets');
  await page.screenshot({ path: path.join(SHOTS, 'preset-picker.png') });
  await page.fill('#preset-search', 'github');
  await page.waitForFunction(() => document.querySelectorAll('.preset-card').length === 1, null, {
    timeout: 5000,
  });
  await page.click('[data-preset-id="github"]');
  await page.waitForFunction(() => document.querySelector('#f-title')?.value === 'GitHub', null, {
    timeout: 5000,
  });
  assert.equal(await page.inputValue('#f-title'), 'GitHub');
  assert.match(await page.inputValue('#f-url'), /github\.com\/login/);
  await page.fill('#f-title', 'GitHub 工作账号');
  await page.fill('#f-username', 'octocat@example.com');
  await page.fill('#f-password', 's3cret-password');
  await page.fill('#f-email', 'octo.personal@example.com');
  await page.fill('#f-phone', '+86 000 0000 0000');
  await page.fill('#f-recovery', ['AAAA-1111', 'BBBB-2222'].join(String.fromCharCode(10)));
  await page.fill('#f-url', 'https://github.com/login');
  await page.fill('#f-otp', 'JBSWY3DPEHPK3PXP');
  await page.waitForSelector('#otp-preview:not([hidden])');
  await page.click('#btn-save');
  await page.waitForSelector('.account-card', { timeout: 20000 });
  await waitToast('已保存');
  assert.equal(await page.locator('#entry-form').count(), 0, 'editor closes after save');
  await page.locator('.account-card .account-top').first().click();
  await page.waitForSelector('#entry-form');
  assert.equal((await page.locator('.account-card .card-index').first().textContent()).trim(), '01');
  assert.match(await page.locator('.account-card .account-username').first().textContent(), /octocat@example\.com/);
  assert.equal((await page.locator('.account-card .site-tag').first().textContent()).trim(), 'GitHub 工作账号');
  assert.equal(await page.locator('.account-card .site-tag-dev').count(), 1);
  const contactRow = page.locator('.account-card .account-contact');
  assert.equal(await contactRow.locator('.contact-item').count(), 3);
  assert.match(await contactRow.textContent(), /octo\.personal@example\.com/);
  assert.match(await contactRow.textContent(), /\+86 000 0000 0000/);
  assert.match(await contactRow.textContent(), /恢复码 2/);
  const otpStrip = page.locator('.account-otp');
  await otpStrip.waitFor();
  assert.match(await otpStrip.locator('.otp-code').textContent(), /点击查看验证码/);
  await page.waitForTimeout(2600);
  await page.evaluate(() => document.querySelector('.otp-box')?.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(SHOTS, 'on-demand.png') });
  await otpStrip.click();
  await page.waitForFunction(
    () => /^\d{3} \d{3}$/.test(document.querySelector('.account-otp .otp-code')?.textContent || ''),
    null,
    { timeout: 8000 }
  );
  await page.waitForFunction(
    () => (document.querySelector('#toast')?.textContent || '').includes('已显示验证码'),
    null,
    { timeout: 5000 }
  );
  await otpStrip.click();
  await page.waitForFunction(
    () => (document.querySelector('#toast')?.textContent || '').includes('验证码已复制'),
    null,
    { timeout: 5000 }
  );
  assert.equal(await page.inputValue('#f-digits'), '6');
  assert.equal(await page.inputValue('#f-period'), '30');
  assert.equal(await page.isVisible('#otp-secret-row'), true);
  assert.match(await page.textContent('#otp-secret-value'), /•/);
  await page.click('[data-editor="toggle-secret"]');
  assert.equal((await page.textContent('#otp-secret-value')).trim(), 'JBSWY3DPEHPK3PXP');
  console.log('entry saved, on-demand code + secret reveal ok');

  /* ---------------- entry history ---------------- */
  // Make a wrong edit, then walk it back via history.
  assert.equal(await page.inputValue('#f-password'), 's3cret-password');
  await page.fill('#f-password', 'oops-wrong-password');
  await page.click('#btn-save');
  await waitToast('已保存');
  await page.locator('.account-card .account-top').first().click();
  await page.waitForSelector('#entry-form');
  await page.click('[data-editor="history"]');
  await page.waitForSelector('.history-table');
  assert.equal(await page.locator('.history-table tbody tr').count(), 1);
  assert.match(await page.textContent('.history-table'), /密码/, 'diff column mentions the changed field');
  await page.click('[data-history-restore="0"]');
  await page.click('[data-confirm="yes"]');
  await page.waitForFunction(
    () => (document.querySelector('#toast')?.textContent || '').includes('已恢复到历史版本'),
    null,
    { timeout: 20000 }
  );
  await page.waitForSelector('.modal-root .modal', { state: 'detached' });
  assert.equal(await page.inputValue('#f-password'), 's3cret-password', 'restored');
  await page.click('[data-editor="history"]');
  await page.waitForSelector('.history-table');
  assert.equal(await page.locator('.history-table tbody tr').count(), 2, 'wrong edit also saved as history');
  await page.click('.modal-head [data-modal-close]');
  console.log('entry history + restore ok');

  /* ---------------- manual account category ---------------- */
  await page.selectOption('#f-category', 'games');
  await page.click('#btn-save');
  await waitToast('已保存');
  await page.waitForSelector('.account-card .site-tag-games');
  assert.equal(await page.locator('.account-card .site-tag-dev').count(), 0, 'manual category overrides preset');
  await page.locator('.account-card .account-top').first().click();
  await page.waitForSelector('#entry-form');
  assert.equal(await page.inputValue('#f-category'), 'games');
  await page.selectOption('#f-category', '');
  await page.click('#btn-save');
  await waitToast('已保存');
  await page.waitForSelector('.account-card .site-tag-dev');
  console.log('manual category override ok');

  /* ---------------- no-2FA entry ---------------- */
  await page.click('#content-head [data-act="new-entry"]');
  await page.waitForSelector('#preset-grid');
  await page.fill('#preset-search', 'gmail');
  await page.waitForFunction(() => document.querySelectorAll('.preset-card').length === 1, null, {
    timeout: 5000,
  });
  await page.click('[data-preset-id="gmail"]');
  await page.waitForFunction(() => document.querySelector('#f-title')?.value === 'Gmail', null, {
    timeout: 5000,
  });
  assert.equal(await page.inputValue('#f-title'), 'Gmail');
  await page.fill('#f-username', 'me@example.com');
  await page.fill('#f-password', 'gmail-pass');
  await page.click('#btn-save');
  await page.waitForFunction(() => document.querySelectorAll('.account-card').length === 2, null, {
    timeout: 20000,
  });
  const gmailCard = page.locator('.account-card', { hasText: 'Gmail' });
  assert.equal(await gmailCard.locator('.account-no-otp').count(), 1);
  assert.match(await gmailCard.locator('.account-no-otp').textContent(), /未设置 2FA/);
  assert.match(await gmailCard.locator('.account-username').textContent(), /me@example\.com/);
  assert.match(await gmailCard.locator('.account-sub').textContent(), /google\.com/);
  assert.equal((await gmailCard.locator('.site-tag').textContent()).trim(), 'Gmail');
  assert.equal(await gmailCard.locator('.site-tag-mail').count(), 1);
  assert.equal(await page.locator('.account-card .card-index').count(), 2);
  console.log('no-2FA entry saved');

  /* ---------------- persistence ---------------- */
  await page.reload();
  await page.waitForSelector('#app:not([hidden])', { timeout: 20000 });
  await page.waitForSelector('.account-card', { timeout: 20000 });
  assert.equal(await page.locator('.account-card').count(), 2);
  assert.match(await page.locator('.account-card .account-contact').first().textContent(), /octo\.personal@example\.com/);
  console.log('persistence ok');

  /* ---------------- lock / unlock ---------------- */
  await page.click('#btn-lock');
  await page.waitForSelector('#lock-form', { timeout: 10000 });
  await page.screenshot({ path: path.join(SHOTS, 'lock.png') });
  await page.fill('#lock-form input[name="password"]', MASTER);
  await page.click('#lock-form button[type="submit"]');
  await page.waitForSelector('#app:not([hidden])', { timeout: 20000 });
  await page.waitForSelector('.account-card');
  console.log('lock / unlock ok');

  /* ---------------- CSV import ---------------- */
  const csvImport = path.join(userDataDir, 'import.csv');
  await writeFile(
    csvImport,
    'Group,Title,Username,Password,URL,Notes,TOTP\nPersonal,Mail,me@example.com,pw123,https://mail.example.com,,JBSWY3DPEHPK3PXP\n',
    'utf8'
  );
  await page.click('#btn-import');
  await page.waitForSelector('#btn-do-import');
  await page.setInputFiles('#import-file', csvImport);
  await page.click('#btn-do-import');
  await page.waitForFunction(() => document.querySelectorAll('.account-card').length === 3, null, { timeout: 20000 });
  console.log('CSV import ok');

  /* ---------------- QR scan ---------------- */
  await page.click('#content-head [data-act="new-entry"]');
  await page.waitForSelector('#preset-grid');
  await page.click('#preset-cancel');
  // Custom URL editing lives in the manager now: add one via the picker flow.
  await page.click('#content-head [data-act="new-entry"]');
  await page.waitForSelector('#preset-grid');
  await page.click('#preset-manage');
  await page.waitForSelector('#preset-admin-list');
  await page.click('#preset-admin-add');
  await page.fill('#preset-admin-form [name="name"]', 'QR Test');
  await page.fill('#preset-admin-form [name="url"]', 'https://qr.example.com');
  await page.click('#preset-admin-form button[type="submit"]');
  await waitToast('常用网站已保存');
  await page.click('.modal-head [data-modal-close]');
  await page.waitForSelector('#preset-grid');
  await page.fill('#preset-search', 'QR Test');
  await page.click('.preset-card:has-text("QR Test")');
  await page.waitForSelector('#f-title');
  await page.click('[data-editor="scan"]');
  await page.waitForSelector('#scan-upload');
  await page.setInputFiles('#scan-file', QR_FIXTURE);
  await page.waitForFunction(
    () => (document.querySelector('#f-otp')?.value || '').includes('JBSWY3DPEHPK3PXP'),
    null,
    { timeout: 15000 }
  );
  assert.match(await page.textContent('#otp-hint'), /6 位 · 30 秒 · SHA-1/);
  await page.fill('#f-title', '二维码扫描测试');
  await page.fill('#f-url', 'https://qr.example.com');
  await page.click('#btn-save');
  await page.waitForFunction(() => document.querySelectorAll('.account-card').length === 4, null, { timeout: 20000 });
  console.log('QR scan ok');

  /* ---------------- table view ---------------- */
  await page.click('#content-head [data-act="view-table"]');
  await page.waitForSelector('.account-table');
  assert.equal(await page.locator('.account-table thead th').count(), 13, '13 columns');
  assert.equal(await page.locator('.account-table tbody tr').count(), 4);
  const githubRow = page.locator('.account-table tbody tr', { hasText: 'octocat@example.com' }).first();
  const githubRowText = await githubRow.textContent();
  assert.match(githubRowText, /GitHub 工作账号/);
  assert.match(githubRowText, /github\.com/);
  assert.match(githubRowText, /octo\.personal@example\.com/);
  assert.match(githubRowText, /\+86 000 0000 0000/);
  assert.match(githubRowText, /2 条/, 'recovery code count');
  assert.match(githubRowText, /6 位 \/ 30s/, '2FA parameters');
  assert.equal((await githubRow.locator('.table-dots').textContent()).trim(), '••••••••');
  await page.screenshot({ path: path.join(SHOTS, 'table.png') });

  await page.click('[data-table-sort="username"]');
  assert.equal(
    await page.locator('[data-table-sort="username"]').evaluate((el) => el.classList.contains('active')),
    true
  );
  assert.match(await page.textContent('[data-table-sort="username"]'), /↓|↑/);
  await page.click('[data-table-sort="username"]');
  await page.click('#content-head [data-act="view-cards"]');
  await page.waitForSelector('.cards-grid');
  console.log('table view ok');

  /* ---------------- custom preset catalog ---------------- */
  await page.click('#content-head [data-act="new-entry"]');
  await page.waitForSelector('#preset-grid');
  assert.equal(await page.locator('#preset-custom').count(), 0, 'redundant custom URL button is gone');
  await page.click('#preset-manage');
  await page.waitForSelector('#preset-admin-list');
  await page.click('#preset-admin-add');
  await page.fill('#preset-admin-form [name="name"]', '我的 NAS');
  await page.fill('#preset-admin-form [name="url"]', 'https://nas.example.com');
  await page.selectOption('#preset-admin-form [name="category"]', 'dev');
  await page.setInputFiles('#preset-logo-file', LOGO_FIXTURE);
  await page.waitForFunction(
    () => document.querySelector('#preset-logo-preview img[data-avatar-img]')?.src.startsWith('data:image/png'),
    null,
    { timeout: 5000 }
  );
  await page.click('#preset-admin-form button[type="submit"]');
  await waitToast('常用网站已保存');
  assert.equal(await page.locator('.preset-admin-row', { hasText: '我的 NAS' }).count(), 1);
  assert.match(
    await page.locator('.preset-admin-row:has-text("我的 NAS") .avatar img').getAttribute('src'),
    /^data:image\/png/,
    'custom preset logo is stored'
  );

  // inline recategorize a custom site
  await page.selectOption('.preset-admin-row:has-text("我的 NAS") [data-admin-cat]', 'shopping');
  await waitToast('分类已更新');
  await page.fill('#preset-admin-search', 'nas');
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(SHOTS, 'preset-manager.png') });
  await page.fill('#preset-admin-search', '');

  // edit a built-in category, then restore the default
  await page.fill('#preset-admin-search', 'github');
  await page.selectOption('.preset-admin-row:has-text("GitHub") [data-admin-cat]', 'social');
  await waitToast('分类已更新');
  await page.click('.preset-admin-row:has-text("GitHub") [data-admin-reset]');
  await waitToast('已恢复默认名称与分类');

  // category CRUD: add a custom category, apply it to a site, then delete it
  await page.click('[data-admin-view="categories"]');
  await page.waitForSelector('#preset-category-list');
  await page.click('#preset-category-add');
  await page.fill('#category-form [name="label"]', '工作账号');
  await page.fill('#category-form [name="color"]', '#ff3366');
  await page.click('#category-form button[type="submit"]');
  await waitToast('类别已保存');
  const workRow = page.locator('#preset-category-list .preset-admin-row', { hasText: '工作账号' });
  assert.equal(await workRow.count(), 1);
  const workId = await workRow.locator('.preset-admin-domain').textContent();
  assert.match(workId, /^cat_/);
  assert.equal(
    await workRow.locator('.category-swatch').evaluate((el) => getComputedStyle(el).backgroundColor),
    'rgb(255, 51, 102)',
    'custom category color is applied'
  );
  await page.screenshot({ path: path.join(SHOTS, 'preset-categories.png') });

  await page.click('[data-admin-view="sites"]');
  await page.fill('#preset-admin-search', 'nas');
  await page.selectOption('.preset-admin-row:has-text("我的 NAS") [data-admin-cat]', workId.trim());
  await waitToast('分类已更新');

  await page.click('[data-admin-view="categories"]');
  await page.click(`.preset-admin-row:has-text("工作账号") [data-category-delete="${workId.trim()}"]`);
  const confirmButton = page.locator('[data-confirm="yes"]');
  await confirmButton.waitFor();
  await confirmButton.click();
  await waitToast('类别已删除');
  await page.click('[data-admin-view="sites"]');
  await page.fill('#preset-admin-search', 'nas');
  assert.equal(
    await page.locator('.preset-admin-row:has-text("我的 NAS") [data-admin-cat]').inputValue(),
    'other',
    'deleting a category falls back to "other"'
  );
  await page.fill('#preset-admin-search', '');

  // built-in categories can be renamed / recolored / deleted as well
  await page.click('[data-admin-view="categories"]');
  await page.click('[data-category-edit="games"]');
  await page.fill('#category-form [name="label"]', '游戏娱乐');
  await page.fill('#category-form [name="color"]', '#123456');
  await page.click('#category-form button[type="submit"]');
  await waitToast('类别已保存');
  assert.equal(
    await page.locator('#preset-category-list .preset-admin-row', { hasText: '游戏娱乐' }).count(),
    1
  );
  await page.click('[data-category-delete="games"]');
  await page.waitForSelector('[data-confirm="yes"]');
  await page.click('[data-confirm="yes"]');
  await waitToast('类别已删除');
  await page.click('[data-admin-view="sites"]');
  await page.fill('#preset-admin-search', 'steam');
  assert.equal(
    await page.locator('.preset-admin-row:has-text("Steam") [data-admin-cat]').inputValue(),
    'other',
    'deleting a built-in category moves its presets to other'
  );
  await page.fill('#preset-admin-search', '');

  // closing the manager returns to the picker, where the custom site is selectable
  await page.click('.modal-head [data-modal-close]');
  await page.waitForSelector('#preset-grid');
  assert.equal(await page.locator('[data-preset-cat="games"]').count(), 0, 'deleted category tab is gone');
  await page.fill('#preset-search', 'nas');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.preset-card', { hasText: '我的 NAS' }).count(), 1);
  assert.match(
    await page.locator('.preset-card', { hasText: '我的 NAS' }).locator('.avatar img').getAttribute('src'),
    /^data:image\/png/,
    'picker uses the custom preset logo'
  );
  await page.click('#preset-cancel');
  console.log('custom preset catalog ok');

  /* ---------------- account custom logo ---------------- */
  const logoCard = () => page.locator('.account-card', { hasText: 'octocat@example.com' }).first();
  await logoCard().locator('.account-top').click();
  await page.waitForSelector('#entry-form');
  await page.setInputFiles('#f-logo-file', LOGO_FIXTURE);
  await page.waitForFunction(
    () => document.querySelector('.logo-editor .avatar img[data-avatar-img]')?.src.startsWith('data:image/png'),
    null,
    { timeout: 5000 }
  );
  await page.click('#btn-save');
  await waitToast('已保存');
  assert.equal(
    await logoCard().locator('.avatar img[src^="data:image"]').count(),
    1,
    'account card shows the uploaded logo'
  );
  await logoCard().locator('.account-top').click();
  await page.waitForSelector('#entry-form');
  await page.click('[data-editor="clear-logo"]');
  await page.click('#btn-save');
  await waitToast('已保存');
  assert.equal(
    await logoCard().locator('.avatar img[src^="data:image"]').count(),
    0,
    'clearing restores the website favicon/letter fallback'
  );
  console.log('account custom logo ok');

  /* ---------------- export KDBX ---------------- */
  await page.click('#btn-export');
  const exported = await downloadFile('[data-export="kdbx"]', path.join(OUT, 'e2e-export.kdbx'));
  await page.click('.modal-head [data-modal-close]');
  console.log(`exported ${exported}`);

  /* ---------------- merge import (duplicates) ---------------- */
  await page.click('#btn-import');
  await page.waitForSelector('#btn-do-import');
  await page.setInputFiles('#import-file', exported);
  await page.fill('#import-password', MASTER);
  await page.click('#btn-do-import');
  await waitToast('跳过 4 条');
  assert.equal(await page.locator('.account-card').count(), 4);
  console.log('KDBX merge import ok (all duplicates skipped)');

  /* ---------------- CSV / JSON export ---------------- */
  await page.click('#btn-export');
  const csvOut = await downloadFile('[data-export="csv"]', path.join(OUT, 'e2e-export.csv'));
  const csvText = await readFile(csvOut, 'utf8');
  assert.match(csvText, /octocat@example\.com/);
  assert.match(csvText, /otpauth:\/\/totp\//);
  assert.match(csvText, /Email,Phone,Recovery Codes/);
  assert.match(csvText, /octo\.personal@example\.com/);
  assert.match(csvText, /AAAA-1111/);

  const jsonOut = await downloadFile('[data-export="json"]', path.join(OUT, 'e2e-export.json'));
  const json = JSON.parse(await readFile(jsonOut, 'utf8'));
  assert.equal(json.entries.length, 4);
  const contactEntry = json.entries.find((entry) => entry.email === 'octo.personal@example.com');
  assert.ok(contactEntry);
  assert.equal(contactEntry.phone, '+86 000 0000 0000');
  assert.match(contactEntry.recovery, /AAAA-1111/);
  await page.click('.modal-head [data-modal-close]');
  console.log('CSV / JSON export ok');

  /* ---------------- settings + change master password ---------------- */
  await page.click('#btn-settings');
  await page.waitForSelector('#rename-form');
  await page.fill('#rename-form input[name="vaultName"]', 'E2E 改名后的钥匣');
  await page.click('#rename-form button[type="submit"]');
  await waitToast('保险库名称已更新');
  await page.waitForSelector('#set-autolock');
  await page.selectOption('#set-autolock', '5');
  await page.selectOption('#set-code-mode', 'always');
  await page.click('#btn-save-settings');
  await waitToast('设置已保存');
  await page.click('.modal-head [data-modal-close]');

  await page.click('#btn-settings');
  await page.waitForSelector('#rename-form');
  await page.fill('#rename-form input[name="vaultName"]', 'E2E 改名后的钥匣');
  await page.click('#rename-form button[type="submit"]');
  await waitToast('保险库名称已更新');
  await page.waitForSelector('#set-autolock');
  assert.equal(await page.inputValue('#set-autolock'), '5');
  assert.equal(await page.inputValue('#set-code-mode'), 'always');
  assert.equal(await page.inputValue('#rename-form input[name="vaultName"]'), 'E2E 改名后的钥匣');
  await page.waitForSelector('#password-form');
  await page.fill('#password-form input[name="current"]', MASTER);
  const nextMaster = 'abc';
  await page.fill('#password-form input[name="next"]', nextMaster);
  await page.fill('#password-form input[name="confirm"]', nextMaster);
  await page.click('#password-form button[type="submit"]');
  await waitToast('主密码已更新');
  await page.click('.modal-head [data-modal-close]');

  await page.click('#btn-lock');
  await page.waitForSelector('#lock-form');
  await page.fill('#lock-form input[name="password"]', MASTER);
  await page.click('#lock-form button[type="submit"]');
  await page.waitForSelector('#lock-form [data-error]:not([hidden])', { timeout: 15000 });
  assert.match(await page.textContent('#lock-form [data-error]'), /主密码错误/);
  MASTER = nextMaster;
  await page.fill('#lock-form input[name="password"]', MASTER);
  await page.click('#lock-form button[type="submit"]');
  await page.waitForSelector('#app:not([hidden])', { timeout: 30000 });
  await page.waitForSelector('.account-card');
  console.log('rename + change master password ok (3 chars accepted)');

  /* ---------------- autofill DOM (real Chromium layout) ---------------- */
  const login = await context.newPage();
  await login.goto(
    'data:text/html,' +
      encodeURIComponent(
        '<!doctype html><body><form><input name="username" autocomplete="username"><input name="password" type="password" autocomplete="current-password"><input name="otp" autocomplete="one-time-code" maxlength="6"></form></body>'
      )
  );
  const contentScript = await readFile(path.join(EXT, 'content/autofill.js'), 'utf8');
  const filled = await login.evaluate(
    async (source) => {
      let listener = null;
      const fakeChrome = {
        runtime: {
          onMessage: {
            addListener(fn) {
              listener = fn;
            },
          },
        },
      };
      new Function('chrome', source)(fakeChrome);
      return await new Promise((resolve) => {
        listener(
          { type: 'sv:fill', data: { username: 'u@example.com', password: 'p@ss', totp: '123456' } },
          null,
          resolve
        );
      });
    },
    contentScript
  );
  assert.equal(filled.filled.username, true);
  assert.equal(filled.filled.password, true);
  assert.equal(filled.filled.totp, true);
  const values = await login.evaluate(() => Array.from(document.querySelectorAll('input')).map((el) => el.value));
  assert.deepEqual(values, ['u@example.com', 'p@ss', '123456']);
  await login.close();
  console.log('autofill DOM ok');

  /* ---------------- final screenshots ---------------- */
  await page.click('#site-list [data-site=""]');
  await page.waitForFunction(() => document.querySelectorAll('.account-card').length === 4);
  await page.click('.account-card:has-text("octocat@example.com")');
  await page.waitForSelector('#entry-form');
  await page.click('[data-editor="qr"]');
  await page.waitForSelector('.qr-box svg', { timeout: 10000 });
  await page.click('.modal-head [data-modal-close]');
  await page.evaluate(() => {
    const scroll = document.querySelector('.editor-scroll');
    if (scroll) {
      scroll.scrollTop = 0;
    }
  });
  await page.waitForTimeout(2800); // let transient toasts disappear
  await page.screenshot({ path: path.join(SHOTS, 'manager.png') });

  await page.click('#site-list [data-site=""]');
  await page.click('#content-head [data-act="new-entry"]');
  await page.waitForSelector('#preset-grid');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(SHOTS, 'presets.png') });
  await page.click('.modal-head [data-modal-close]');

  // Back to the default on-demand mode for the popup check.
  await page.click('#btn-settings');
  await page.waitForSelector('#set-code-mode');
  await page.selectOption('#set-code-mode', 'ondemand');
  await page.click('#btn-save-settings');
  await waitToast('设置已保存');
  await page.click('.modal-head [data-modal-close]');

  const popup = await context.newPage();
  popup.on('pageerror', (error) => errors.push(`popup pageerror: ${error.message}`));
  popup.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`popup console: ${message.text()}`);
    }
  });
  await popup.setViewportSize({ width: 392, height: 700 });
  await popup.goto(`chrome-extension://${extensionId}/ui/popup.html`);
  await popup.waitForSelector('.entry-card', { timeout: 20000 });
  const mailCard = popup.locator('.entry-card', { hasText: 'me@example.com' }).first();
  assert.match(await mailCard.locator('.entry-username').textContent(), /me@example\.com/);
  assert.match(await mailCard.locator('.entry-sub').textContent(), /example\.com/);
  const popupOtp = popup.locator('.otp-strip').first();
  await popupOtp.waitFor();
  assert.match(await popupOtp.locator('.otp-code').textContent(), /点击查看验证码/);
  await popup.locator('.site-block').last().locator('.site-row').click();
  await popupOtp.click();
  await popup.waitForFunction(
    () => /^\d{3} \d{3}$/.test(document.querySelector('.otp-strip .otp-code')?.textContent || ''),
    null,
    { timeout: 8000 }
  );
  await popup.waitForTimeout(2800);
  await popup.screenshot({ path: path.join(SHOTS, 'popup.png') });
  await popupOtp.click();
  await popup.waitForFunction(
    () => (document.querySelector('#toast')?.textContent || '').includes('验证码已复制'),
    null,
    { timeout: 5000 }
  );
  console.log('popup ok');

  assert.equal(errors.length, 0, `runtime errors:\n${errors.join('\n')}`);
  console.log('\nE2E PASS');
} finally {
  await context.close();
  await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  }
}
