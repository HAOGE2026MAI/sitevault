// RFC 4180 CSV parsing plus import/export mapping for KeePassXC, Chrome/Edge,
// Bitwarden and 1Password exports.

const KEEPASSXC_COLUMNS = [
  'Group',
  'Title',
  'Username',
  'Password',
  'URL',
  'Notes',
  'TOTP',
  'Icon',
  'Last Modified',
  'Created',
  'Email',
  'Phone',
  'Recovery Codes',
  'Category',
];

export function parseCsv(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (source[i + 1] === '\n') {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => String(cell).trim() !== ''));
}

export function toCsv(rows) {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const value = String(cell ?? '');
          if (/[",\r\n]/.test(value)) {
            return `"${value.replace(/"/g, '""')}"`;
          }
          return value;
        })
        .join(',')
    )
    .join('\r\n');
}

function headerIndex(headers, ...names) {
  for (const name of names) {
    const index = headers.indexOf(name);
    if (index !== -1) {
      return index;
    }
  }
  return -1;
}

function cell(row, index) {
  return index >= 0 && index < row.length ? String(row[index] ?? '').trim() : '';
}

/**
 * Convert CSV rows into plain entry drafts.
 * @returns {{entries: Array<object>, skipped: number, source: string}}
 */
export function csvToEntries(rows) {
  if (!rows || rows.length < 2) {
    return { entries: [], skipped: 0, source: 'unknown' };
  }
  const headers = rows[0].map((h) => String(h ?? '').trim().toLowerCase());
  const isBitwarden = headers.includes('login_uri') || headers.includes('login_password');
  const isKeePassXC = headers.includes('title') && headers.includes('group') && headers.includes('totp');

  const columns = {
    title: headerIndex(headers, 'title', 'name', 'account'),
    username: headerIndex(headers, 'username', 'user name', 'user', 'login_username', 'login'),
    password: headerIndex(headers, 'password', 'login_password'),
    url: headerIndex(headers, 'url', 'website', 'site', 'login_uri', 'web site'),
    notes: headerIndex(headers, 'notes', 'note', 'comment', 'comments'),
    otp: headerIndex(headers, 'totp', 'otp', 'otpauth', 'login_totp', 'one-time password'),
    email: headerIndex(headers, 'email', 'e-mail', 'sv email'),
    phone: headerIndex(headers, 'phone', 'mobile', 'telephone', 'sv phone'),
    recovery: headerIndex(headers, 'recovery codes', 'recovery', 'backup codes', 'sv recovery'),
    category: headerIndex(headers, 'category', 'sv category', '类型', '类别'),
    group: headerIndex(headers, 'group', 'folder'),
    type: headerIndex(headers, 'type'),
  };

  if (columns.password === -1) {
    return { entries: [], skipped: rows.length - 1, source: 'unknown' };
  }

  const entries = [];
  let skipped = 0;
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (isBitwarden) {
      const type = cell(row, columns.type).toLowerCase();
      if (type && type !== 'login') {
        skipped += 1;
        continue;
      }
    }
    const draft = {
      title: cell(row, columns.title),
      username: cell(row, columns.username),
      password: cell(row, columns.password),
      url: cell(row, columns.url),
      notes: cell(row, columns.notes),
      otp: cell(row, columns.otp),
      email: cell(row, columns.email),
      phone: cell(row, columns.phone),
      recovery: cell(row, columns.recovery),
      category: cell(row, columns.category),
      group: cell(row, columns.group),
    };
    if (!draft.password && !draft.username && !draft.otp) {
      skipped += 1;
      continue;
    }
    if (!draft.title) {
      draft.title = draft.url || draft.username || '未命名';
    }
    entries.push(draft);
  }

  return {
    entries,
    skipped,
    source: isBitwarden ? 'Bitwarden' : isKeePassXC ? 'KeePassXC' : 'CSV',
  };
}

export function entriesToCsvRows(entries) {
  const rows = [KEEPASSXC_COLUMNS];
  for (const entry of entries) {
    rows.push([
      entry.group || '',
      entry.title || '',
      entry.username || '',
      entry.password || '',
      entry.url || '',
      entry.notes || '',
      entry.otp?.raw || entry.otpUri || '',
      '0',
      entry.updatedAt ? new Date(entry.updatedAt).toISOString() : '',
      entry.createdAt ? new Date(entry.createdAt).toISOString() : '',
      entry.email || '',
      entry.phone || '',
      entry.recovery || '',
      entry.category || '',
    ]);
  }
  return rows;
}
