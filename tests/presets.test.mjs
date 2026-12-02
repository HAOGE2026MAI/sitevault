import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SITE_PRESETS,
  PRESET_CATEGORIES,
  DEFAULT_CATEGORIES,
  filterPresets,
  findPreset,
  matchPresetForUrl,
  categoryLabel,
  categoryColor,
  mergePresets,
  isPresetCategory,
  isKnownCategory,
  safeCategoryId,
  sanitizeCategoryColor,
  normalizeCategories,
} from '../src/lib/presets.js';
import { siteKeyOf } from '../src/lib/sites.js';

test('preset catalog is well formed', () => {
  assert.ok(SITE_PRESETS.length >= 50, 'should ship a useful catalog');
  const ids = new Set();
  const categoryIds = new Set(PRESET_CATEGORIES.map((category) => category.id));
  for (const preset of SITE_PRESETS) {
    assert.ok(preset.id && !ids.has(preset.id), `duplicate preset id: ${preset.id}`);
    ids.add(preset.id);
    assert.ok(preset.name.trim(), `missing name: ${preset.id}`);
    assert.ok(preset.domain.trim(), `missing domain: ${preset.id}`);
    assert.ok(categoryIds.has(preset.category), `unknown category: ${preset.id}`);
    const url = new URL(preset.url);
    assert.equal(url.protocol, 'https:', `preset must use https: ${preset.id}`);
    assert.ok(siteKeyOf(preset.url), `preset URL must group into a site: ${preset.id}`);
  }
});

test('preset search covers names, domains, aliases and Chinese keywords', () => {
  assert.deepEqual(filterPresets('github', 'all').map((preset) => preset.id), ['github']);
  assert.ok(filterPresets('邮箱').length >= 3);
  assert.ok(filterPresets('服务器').length >= 3);
  assert.ok(filterPresets('steam').some((preset) => preset.id === 'steam'));
  assert.equal(filterPresets('绝对不存在的网站xyz').length, 0);
  assert.equal(findPreset('aliyun')?.name, '阿里云');
  assert.equal(categoryLabel('dev'), '开发与云');
  assert.equal(categoryLabel('nonsense'), '其他');
});

test('category filtering and featured ordering', () => {
  const dev = filterPresets('', 'dev');
  assert.ok(dev.length >= 10);
  assert.ok(dev.every((preset) => preset.category === 'dev'));

  const all = filterPresets('', 'all');
  const lastFeatured = all.reduce((last, preset, index) => (preset.featured ? index : last), -1);
  const firstPlain = all.findIndex((preset) => !preset.featured);
  assert.ok(lastFeatured >= 0, 'some presets are featured');
  assert.ok(firstPlain === -1 || lastFeatured < firstPlain, 'featured presets come first');

  const search = filterPresets('github', 'social');
  assert.equal(search.length, 0, 'category and query are combined');
});

test('accounts match presets by exact host, then registrable domain', () => {
  assert.equal(matchPresetForUrl('https://discord.com/login')?.id, 'discord');
  assert.equal(matchPresetForUrl('https://mail.google.com/')?.id, 'gmail');
  assert.equal(matchPresetForUrl('https://accounts.google.com/')?.id, 'google');
  assert.equal(matchPresetForUrl('https://github.com/login')?.id, 'github');
  assert.equal(matchPresetForUrl('https://www.google.com/')?.id, 'google');
  assert.equal(matchPresetForUrl('https://unknown.example.com/'), null);
  assert.equal(matchPresetForUrl(''), null);
  assert.equal(matchPresetForUrl('https://discord.com/login')?.category, 'social');
});

test('user presets merge with built-ins, overrides keep identity', () => {
  assert.equal(isPresetCategory('dev'), true);
  assert.equal(isPresetCategory('all'), false);
  assert.equal(isPresetCategory('nope'), false);

  const merged = mergePresets(
    SITE_PRESETS,
    [{ id: 'custom:nas', name: '我的 NAS', url: 'https://nas.example.com/', domain: 'example.com', category: 'dev', logo: 'data:image/png;base64,AAAA' }],
    { github: { name: 'GitHub 代码', category: 'social' } }
  );
  assert.equal(merged.length, SITE_PRESETS.length + 1);

  const github = merged.find((preset) => preset.id === 'github');
  assert.equal(github.name, 'GitHub 代码');
  assert.equal(github.category, 'social');
  assert.equal(github.overridden, true);
  assert.equal(github.url, 'https://github.com/login', 'built-in URL stays');

  const nas = merged.find((preset) => preset.id === 'custom:nas');
  assert.equal(nas.custom, true);
  assert.equal(nas.category, 'dev');
  assert.equal(nas.logo, 'data:image/png;base64,AAAA');

  assert.equal(matchPresetForUrl('https://nas.example.com/', merged)?.name, '我的 NAS');
  assert.equal(filterPresets('nas', 'all', merged).length, 1);
  assert.equal(findPreset('custom:nas', merged)?.name, '我的 NAS');
  assert.equal(findPreset('github', merged)?.category, 'social');

  const redirected = mergePresets(SITE_PRESETS, [], {
    github: { name: 'GitHub 企业版', category: 'dev', url: 'https://ghe.example.com/login', domain: 'example.com' },
  });
  assert.equal(matchPresetForUrl('https://ghe.example.com/login', redirected)?.name, 'GitHub 企业版');
  assert.equal(redirected.find((preset) => preset.id === 'github')?.url, 'https://ghe.example.com/login');
});

test('custom categories: labels, colors and safety', () => {
  const cats = [
    ...DEFAULT_CATEGORIES,
    { id: 'work', label: '工作账号', color: '#123abc' },
  ];
  assert.equal(categoryLabel('work', cats), '工作账号');
  assert.equal(categoryColor('work', cats), '#123abc');
  assert.equal(categoryColor('missing', cats), '#64748b');
  assert.equal(isKnownCategory('work', cats), true);
  assert.equal(isKnownCategory('work;bad', cats), false);
  assert.equal(safeCategoryId('work'), true);
  assert.equal(safeCategoryId('cat_abc-1'), true);
  assert.equal(safeCategoryId('work;color:red'), false);
  assert.equal(sanitizeCategoryColor('#123abc'), '#123abc');
  assert.equal(sanitizeCategoryColor('url(#x)'), '');

  const merged = mergePresets(
    SITE_PRESETS,
    [{ id: 'custom:1', name: 'NAS', url: 'https://nas.local', category: 'work' }],
    { github: { name: 'GH', category: 'work', url: 'https://github.com/login' } },
    cats
  );
  assert.equal(merged[0].category, 'work');
  assert.equal(merged.find((preset) => preset.id === 'github').category, 'work');
  assert.equal(filterPresets('', 'work', merged, cats).length, 2);

  const normalized = normalizeCategories([...cats, { id: 'bad id', label: 'x', color: '#fff' }]);
  assert.equal(normalized.some((item) => item.id === 'bad id'), false);
  assert.equal(normalized.some((item) => item.id === 'other'), true);
});
