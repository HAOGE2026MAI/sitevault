// Built-in catalog shown when creating an account. Selecting one only
// prefills the title and URL; nothing is sent anywhere and 2FA stays optional.

import { hostOf, siteKeyOf } from './sites.js';
import { sanitizeLogoDataUrl } from './images.js';

export const PRESET_CATEGORIES = [
  { id: 'all', label: '全部' },
  { id: 'dev', label: '开发与云' },
  { id: 'mail', label: '邮箱与办公' },
  { id: 'social', label: '社交与内容' },
  { id: 'shopping', label: '购物与支付' },
  { id: 'games', label: '游戏' },
  { id: 'other', label: '其他' },
];

/**
 * @typedef {object} SitePreset
 * @property {string} id
 * @property {string} name
 * @property {string} domain
 * @property {string} url
 * @property {string} category
 * @property {boolean} [featured]
 * @property {string[]} [aliases]
 */

/** @type {SitePreset[]} */
export const SITE_PRESETS = [
  // 开发与云
  { id: 'github', name: 'GitHub', domain: 'github.com', url: 'https://github.com/login', category: 'dev', featured: true, aliases: ['git', '代码', '仓库'] },
  { id: 'gitlab', name: 'GitLab', domain: 'gitlab.com', url: 'https://gitlab.com/users/sign_in', category: 'dev', aliases: ['git', '代码'] },
  { id: 'gitee', name: 'Gitee', domain: 'gitee.com', url: 'https://gitee.com/login', category: 'dev', aliases: ['码云', '代码'] },
  { id: 'bitbucket', name: 'Bitbucket', domain: 'bitbucket.org', url: 'https://bitbucket.org/account/signin/', category: 'dev' },
  { id: 'stackoverflow', name: 'Stack Overflow', domain: 'stackoverflow.com', url: 'https://stackoverflow.com/users/login', category: 'dev', aliases: ['问答'] },
  { id: 'npm', name: 'npm', domain: 'npmjs.com', url: 'https://www.npmjs.com/login', category: 'dev', aliases: ['node', '包'] },
  { id: 'dockerhub', name: 'Docker Hub', domain: 'docker.com', url: 'https://hub.docker.com/', category: 'dev', aliases: ['docker', '容器'] },
  { id: 'cloudflare', name: 'Cloudflare', domain: 'cloudflare.com', url: 'https://dash.cloudflare.com/login', category: 'dev', aliases: ['cdn', '域名'] },
  { id: 'vercel', name: 'Vercel', domain: 'vercel.com', url: 'https://vercel.com/login', category: 'dev', aliases: ['部署'] },
  { id: 'netlify', name: 'Netlify', domain: 'netlify.com', url: 'https://app.netlify.com/', category: 'dev', aliases: ['部署'] },
  { id: 'aws', name: 'AWS', domain: 'aws.amazon.com', url: 'https://console.aws.amazon.com/', category: 'dev', aliases: ['亚马逊云', '服务器'] },
  { id: 'azure', name: 'Azure', domain: 'azure.com', url: 'https://portal.azure.com/', category: 'dev', aliases: ['微软云', '服务器'] },
  { id: 'aliyun', name: '阿里云', domain: 'aliyun.com', url: 'https://account.aliyun.com/login/login.htm', category: 'dev', featured: true, aliases: ['阿里', '服务器', '云'] },
  { id: 'tencentcloud', name: '腾讯云', domain: 'tencent.com', url: 'https://cloud.tencent.com/login', category: 'dev', aliases: ['腾讯', '服务器', '云'] },
  { id: 'huaweicloud', name: '华为云', domain: 'huaweicloud.com', url: 'https://auth.huaweicloud.com/', category: 'dev', aliases: ['华为', '服务器', '云'] },
  { id: 'digitalocean', name: 'DigitalOcean', domain: 'digitalocean.com', url: 'https://cloud.digitalocean.com/login', category: 'dev', aliases: ['服务器', 'vps'] },
  { id: 'vultr', name: 'Vultr', domain: 'vultr.com', url: 'https://my.vultr.com/', category: 'dev', aliases: ['服务器', 'vps'] },
  { id: 'linode', name: 'Akamai Linode', domain: 'linode.com', url: 'https://login.linode.com/', category: 'dev', aliases: ['服务器', 'vps'] },
  { id: 'namecheap', name: 'Namecheap', domain: 'namecheap.com', url: 'https://www.namecheap.com/myaccount/login/', category: 'dev', aliases: ['域名'] },

  // 邮箱与办公
  { id: 'google', name: 'Google', domain: 'google.com', url: 'https://accounts.google.com/', category: 'mail', featured: true, aliases: ['谷歌', '账号'] },
  { id: 'gmail', name: 'Gmail', domain: 'mail.google.com', url: 'https://mail.google.com/', category: 'mail', featured: true, aliases: ['谷歌邮箱', '邮箱'] },
  { id: 'microsoft', name: 'Microsoft', domain: 'login.microsoftonline.com', url: 'https://login.microsoftonline.com/', category: 'mail', featured: true, aliases: ['微软', '账号'] },
  { id: 'outlook', name: 'Outlook', domain: 'outlook.live.com', url: 'https://outlook.live.com/', category: 'mail', aliases: ['微软邮箱', '邮箱'] },
  { id: 'apple', name: 'Apple', domain: 'appleid.apple.com', url: 'https://appleid.apple.com/', category: 'mail', featured: true, aliases: ['苹果', 'icloud', '账号'] },
  { id: 'qqmail', name: 'QQ 邮箱', domain: 'mail.qq.com', url: 'https://mail.qq.com/', category: 'mail', aliases: ['qq', '邮箱'] },
  { id: 'netease163', name: '网易邮箱', domain: 'mail.163.com', url: 'https://mail.163.com/', category: 'mail', aliases: ['163', '邮箱'] },
  { id: 'proton', name: 'Proton Mail', domain: 'proton.me', url: 'https://account.proton.me/login', category: 'mail', aliases: ['加密邮箱', '邮箱'] },
  { id: 'fastmail', name: 'Fastmail', domain: 'fastmail.com', url: 'https://app.fastmail.com/login', category: 'mail', aliases: ['邮箱'] },
  { id: 'notion', name: 'Notion', domain: 'notion.so', url: 'https://www.notion.so/login', category: 'mail', aliases: ['笔记', '文档'] },
  { id: 'feishu', name: '飞书', domain: 'feishu.cn', url: 'https://accounts.feishu.cn/', category: 'mail', aliases: ['lark', '办公'] },
  { id: 'dingtalk', name: '钉钉', domain: 'dingtalk.com', url: 'https://login.dingtalk.com/', category: 'mail', aliases: ['阿里', '办公'] },
  { id: 'slack', name: 'Slack', domain: 'slack.com', url: 'https://slack.com/signin', category: 'mail', aliases: ['团队', '办公'] },
  { id: 'zoom', name: 'Zoom', domain: 'zoom.us', url: 'https://zoom.us/signin', category: 'mail', aliases: ['会议'] },
  { id: 'tencentdocs', name: '腾讯文档', domain: 'docs.qq.com', url: 'https://docs.qq.com/', category: 'mail', aliases: ['腾讯', '文档'] },
  { id: 'wechatmp', name: '微信公众平台', domain: 'mp.weixin.qq.com', url: 'https://mp.weixin.qq.com/', category: 'mail', aliases: ['微信', '公众号'] },

  // 社交与内容
  { id: 'weibo', name: '微博', domain: 'weibo.com', url: 'https://weibo.com/login.php', category: 'social', featured: true, aliases: ['新浪微博', '社交'] },
  { id: 'zhihu', name: '知乎', domain: 'zhihu.com', url: 'https://www.zhihu.com/signin', category: 'social', featured: true, aliases: ['问答', '社区'] },
  { id: 'bilibili', name: '哔哩哔哩', domain: 'bilibili.com', url: 'https://passport.bilibili.com/login', category: 'social', featured: true, aliases: ['b站', '视频'] },
  { id: 'xiaohongshu', name: '小红书', domain: 'xiaohongshu.com', url: 'https://www.xiaohongshu.com/', category: 'social', aliases: ['社区', '笔记'] },
  { id: 'douyin', name: '抖音', domain: 'douyin.com', url: 'https://www.douyin.com/', category: 'social', aliases: ['短视频'] },
  { id: 'x', name: 'X', domain: 'x.com', url: 'https://x.com/i/flow/login', category: 'social', aliases: ['twitter', '推特'] },
  { id: 'reddit', name: 'Reddit', domain: 'reddit.com', url: 'https://www.reddit.com/login/', category: 'social', aliases: ['论坛'] },
  { id: 'discord', name: 'Discord', domain: 'discord.com', url: 'https://discord.com/login', category: 'social', aliases: ['聊天'] },
  { id: 'telegram', name: 'Telegram', domain: 'telegram.org', url: 'https://web.telegram.org/', category: 'social', aliases: ['tg', '聊天'] },
  { id: 'facebook', name: 'Facebook', domain: 'facebook.com', url: 'https://www.facebook.com/login', category: 'social', aliases: ['社交'] },
  { id: 'instagram', name: 'Instagram', domain: 'instagram.com', url: 'https://www.instagram.com/accounts/login/', category: 'social', aliases: ['社交', '图片'] },

  // 购物与支付
  { id: 'taobao', name: '淘宝', domain: 'taobao.com', url: 'https://login.taobao.com/', category: 'shopping', featured: true, aliases: ['阿里', '购物'] },
  { id: 'jd', name: '京东', domain: 'jd.com', url: 'https://passport.jd.com/new/login.aspx', category: 'shopping', aliases: ['购物'] },
  { id: 'pinduoduo', name: '拼多多', domain: 'yangkeduo.com', url: 'https://mobile.yangkeduo.com/login.html', category: 'shopping', aliases: ['购物'] },
  { id: 'amazon', name: 'Amazon', domain: 'amazon.com', url: 'https://www.amazon.com/ap/signin', category: 'shopping', aliases: ['亚马逊', '购物'] },
  { id: 'aliexpress', name: '速卖通', domain: 'aliexpress.com', url: 'https://login.aliexpress.com/', category: 'shopping', aliases: ['阿里', '跨境'] },
  { id: 'ebay', name: 'eBay', domain: 'ebay.com', url: 'https://signin.ebay.com/', category: 'shopping', aliases: ['购物'] },
  { id: 'alipay', name: '支付宝', domain: 'alipay.com', url: 'https://auth.alipay.com/login/', category: 'shopping', featured: true, aliases: ['阿里', '支付'] },
  { id: 'paypal', name: 'PayPal', domain: 'paypal.com', url: 'https://www.paypal.com/signin', category: 'shopping', aliases: ['支付'] },
  { id: 'stripe', name: 'Stripe', domain: 'stripe.com', url: 'https://dashboard.stripe.com/login', category: 'shopping', aliases: ['支付', '收款'] },

  // 游戏
  { id: 'steam', name: 'Steam', domain: 'steampowered.com', url: 'https://store.steampowered.com/login/', category: 'games', featured: true, aliases: ['游戏', 'csgo'] },
  { id: 'epic', name: 'Epic Games', domain: 'epicgames.com', url: 'https://www.epicgames.com/id/login', category: 'games', aliases: ['游戏'] },
  { id: 'battlenet', name: 'Battle.net', domain: 'battle.net', url: 'https://account.battle.net/login', category: 'games', aliases: ['暴雪', '游戏'] },
  { id: 'riot', name: 'Riot Games', domain: 'riotgames.com', url: 'https://auth.riotgames.com/', category: 'games', aliases: ['英雄联盟', 'lol'] },
  { id: 'playstation', name: 'PlayStation', domain: 'playstation.com', url: 'https://www.playstation.com/', category: 'games', aliases: ['psn', '索尼'] },
  { id: 'nintendo', name: 'Nintendo', domain: 'nintendo.com', url: 'https://accounts.nintendo.com/', category: 'games', aliases: ['任天堂', 'switch'] },

  // 其他
  { id: 'baidu', name: '百度', domain: 'baidu.com', url: 'https://passport.baidu.com/', category: 'other', aliases: ['搜索'] },
  { id: 'baidupan', name: '百度网盘', domain: 'pan.baidu.com', url: 'https://pan.baidu.com/', category: 'other', aliases: ['百度', '网盘'] },
  { id: 'pan115', name: '115 网盘', domain: '115.com', url: 'https://115.com/', category: 'other', aliases: ['网盘'] },
  { id: 'dropbox', name: 'Dropbox', domain: 'dropbox.com', url: 'https://www.dropbox.com/login', category: 'other', aliases: ['网盘'] },
  { id: 'onedrive', name: 'OneDrive', domain: 'onedrive.live.com', url: 'https://onedrive.live.com/', category: 'other', aliases: ['微软', '网盘'] },
  { id: 'coursera', name: 'Coursera', domain: 'coursera.org', url: 'https://www.coursera.org/?authMode=login', category: 'other', aliases: ['学习', '课程'] },
  { id: 'xiaomi', name: '小米账号', domain: 'account.xiaomi.com', url: 'https://account.xiaomi.com/', category: 'other', aliases: ['小米', 'mi'] },
  { id: 'huawei', name: '华为账号', domain: 'id.cloud.huawei.com', url: 'https://id.cloud.huawei.com/', category: 'other', aliases: ['华为'] },
  { id: 'rail12306', name: '铁路 12306', domain: '12306.cn', url: 'https://kyfw.12306.cn/otn/login/init', category: 'other', aliases: ['火车票', '高铁'] },
  { id: 'douban', name: '豆瓣', domain: 'douban.com', url: 'https://accounts.douban.com/passport/login', category: 'other', aliases: ['书影音'] },
  { id: 'ximalaya', name: '喜马拉雅', domain: 'ximalaya.com', url: 'https://www.ximalaya.com/', category: 'other', aliases: ['播客', '音频'] },
  { id: 'neteasecloud', name: '网易云音乐', domain: 'music.163.com', url: 'https://music.163.com/', category: 'other', aliases: ['网易', '音乐'] },
  { id: 'wechat', name: '微信', domain: 'weixin.qq.com', url: 'https://weixin.qq.com/', category: 'other', aliases: ['腾讯', '聊天'] },
];

/** Real category ids (everything except the "all" tab). */
export const PRESET_CATEGORY_IDS = PRESET_CATEGORIES.filter((item) => item.id !== 'all').map((item) => item.id);

export function isPresetCategory(id, categories = DEFAULT_CATEGORIES) {
  return isKnownCategory(id, categories);
}

/** Built-in categories without the synthetic "all" tab. */
export const DEFAULT_CATEGORIES = PRESET_CATEGORIES.filter((item) => item.id !== 'all').map((item) => ({
  id: item.id,
  label: item.label,
  color: {
    dev: '#2563eb',
    mail: '#b45309',
    social: '#be185d',
    shopping: '#a16207',
    games: '#6d28d9',
    other: '#64748b',
  }[item.id] || '#64748b',
}));

/** Category ids must be safe to embed in class names / KDBX fields. */
export function safeCategoryId(id) {
  return /^[A-Za-z0-9_-]{1,40}$/.test(String(id || ''));
}

/** Accept only #rrggbb colors so inline styles can never inject CSS. */
export function sanitizeCategoryColor(value) {
  const text = String(value || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(text) ? text.toLowerCase() : '';
}

/** Normalize a stored/received category list, always keeping a valid "other". */
export function normalizeCategories(list) {
  const result = [];
  const seen = new Set();
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || !safeCategoryId(item.id) || seen.has(item.id)) {
      continue;
    }
    const label = String(item.label || '').trim().slice(0, 20);
    if (!label) {
      continue;
    }
    seen.add(item.id);
    result.push({ id: item.id, label, color: sanitizeCategoryColor(item.color) || '#64748b' });
  }
  if (!seen.has('other')) {
    result.push({ id: 'other', label: '其他', color: '#64748b' });
  }
  return result;
}

// Bundled logos shipped with the extension (assets/logos/<id>.png). Keeping
// them local avoids any runtime network request.
for (const preset of SITE_PRESETS) {
  preset.logoPath = `assets/logos/${preset.id}.png`;
}

export function categoryLabel(id, categories = PRESET_CATEGORIES) {
  return categories.find((category) => category.id === id)?.label || '其他';
}

export function categoryColor(id, categories = DEFAULT_CATEGORIES) {
  return categories.find((category) => category.id === id)?.color || '#64748b';
}

export function isKnownCategory(id, categories = DEFAULT_CATEGORIES) {
  return categories.some((category) => category.id === id);
}

/**
 * Merge the built-in catalog with user data:
 * - `custom` entries are appended as editable presets;
 * - `overrides[id]` can rename / recategorize a built-in (URL stays immutable).
 */
export function mergePresets(base = SITE_PRESETS, custom = [], overrides = {}, categories = DEFAULT_CATEGORIES) {
  const list = [];
  // User-added sites come first so they are easy to pick without scrolling.
  for (const preset of custom || []) {
    if (!preset?.id || !preset?.name || !preset?.url) {
      continue;
    }
    list.push({
      id: preset.id,
      name: String(preset.name).trim(),
      domain: preset.domain || siteKeyOf(preset.url) || hostOf(preset.url),
      url: preset.url,
      logo: sanitizeLogoDataUrl(preset.logo),
      category: isPresetCategory(preset.category, categories) ? preset.category : 'other',
      custom: true,
      featured: false,
      aliases: [],
    });
  }
  for (const preset of base) {
    const patch = overrides?.[preset.id];
    if (!patch) {
      list.push(preset);
      continue;
    }
    const url = patch.url || preset.url;
    list.push({
      ...preset,
      name: String(patch.name || preset.name).trim() || preset.name,
      category: isPresetCategory(patch.category, categories) ? patch.category : preset.category,
      url,
      domain: patch.domain || siteKeyOf(url) || hostOf(url) || preset.domain,
      logo: sanitizeLogoDataUrl(patch.logo || preset.logo),
      overridden: true,
    });
  }
  return list;
}

export function filterPresets(query = '', category = 'all', presets = SITE_PRESETS, categories = PRESET_CATEGORIES) {
  const needle = String(query ?? '').trim().toLowerCase();
  let list = presets.filter((preset) => category === 'all' || preset.category === category);

  if (needle) {
    list = list.filter((preset) =>
      [preset.name, preset.domain, preset.url, ...(preset.aliases || []), categoryLabel(preset.category, categories)]
        .join(' ')
        .toLowerCase()
        .includes(needle)
    );
  }

  if (!needle && category === 'all') {
    list = [...list].sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)));
  }
  return list;
}

export function findPreset(id, presets = SITE_PRESETS) {
  return presets.find((preset) => preset.id === id) || null;
}

const presetUrlCaches = new WeakMap();

/**
 * Find the catalog entry that best matches an account URL. Exact host match
 * wins (so mail.google.com -> Gmail), then registrable domain (google.com).
 * @param {string} url
 * @param {SitePreset[]} presets merged catalog (built-in + custom)
 * @returns {SitePreset|null}
 */
export function matchPresetForUrl(url, presets = SITE_PRESETS) {
  const key = String(url || '');
  let cache = presetUrlCaches.get(presets);
  if (!cache) {
    cache = new Map();
    presetUrlCaches.set(presets, cache);
  }
  if (cache.has(key)) {
    return cache.get(key);
  }
  const host = hostOf(key);
  const site = siteKeyOf(key);
  let exact = null;
  let fallback = null;
  if (host || site) {
    for (const preset of presets) {
      const presetHost = hostOf(preset.url);
      if (host && presetHost === host) {
        exact = preset;
        break;
      }
      if (!fallback && site && siteKeyOf(preset.url) === site) {
        fallback = preset;
      }
    }
  }
  const result = exact || fallback || null;
  cache.set(key, result);
  return result;
}
