// Site grouping helpers. A "site" is the registrable domain of an entry URL
// (github.com, mail.google.com -> google.com), which is how the UI groups
// multiple accounts that belong to the same website.

import { getDomain } from 'tldts';

export const UNCATEGORIZED = '未分类';

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const OTHER_SCHEME_RE = /^(mailto|tel|file):/i;

export function normalizeUrlInput(input) {
  const raw = String(input ?? '').trim();
  if (!raw) {
    return '';
  }
  if (SCHEME_RE.test(raw) || OTHER_SCHEME_RE.test(raw)) {
    return raw;
  }
  return `https://${raw}`;
}

export function hostOf(url) {
  const raw = normalizeUrlInput(url);
  if (!raw || OTHER_SCHEME_RE.test(raw)) {
    return '';
  }
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function siteKeyOf(url) {
  const host = hostOf(url);
  if (!host) {
    return '';
  }
  try {
    const domain = getDomain(host, { allowPrivateDomains: true, extractHostname: false });
    return (domain || host).toLowerCase();
  } catch {
    return host;
  }
}

export function siteKeyForEntry(entry) {
  const fromUrl = siteKeyOf(entry.url);
  if (fromUrl) {
    return fromUrl;
  }
  if (entry.groupPath && entry.groupPath.length > 0) {
    return entry.groupPath.join('/');
  }
  if (entry.group) {
    return String(entry.group);
  }
  return UNCATEGORIZED;
}

export function siteInitial(site) {
  const clean = String(site || '').replace(/^www\./, '');
  const first = clean.match(/[a-z0-9\u4e00-\u9fa5]/i);
  return (first ? first[0] : '?').toUpperCase();
}

export function hueForSite(site) {
  const text = String(site || '');
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return hash % 360;
}

export function prettyHost(url) {
  const host = hostOf(url);
  return host.replace(/^www\./, '');
}

export function sameSite(a, b) {
  return Boolean(a) && Boolean(b) && a.toLowerCase() === b.toLowerCase();
}

export function matchingEntries(entries, tabUrl) {
  const tabHost = hostOf(tabUrl);
  const tabSite = siteKeyOf(tabUrl);
  if (!tabSite) {
    return { exact: [], sameSite: [] };
  }
  const exact = [];
  const same = [];
  for (const entry of entries) {
    const entryHost = hostOf(entry.url);
    if (tabHost && entryHost === tabHost) {
      exact.push(entry);
    } else if (sameSite(tabSite, siteKeyOf(entry.url))) {
      same.push(entry);
    }
  }
  return { exact, sameSite: same };
}
