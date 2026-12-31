#!/usr/bin/env node
'use strict';

// OmHackz Mirror — static directory listing generated from GitHub Releases.
// Zero dependencies: uses Node's built-in fetch/fs/path.
//
// Usage: node build.js [--repo owner/name] [--out dir] [--input releases.json] [--api url]

const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const DEFAULT_API = 'https://api.github.com';
const STATIC_FILES = ['styles.css', 'mirror.js', 'favicon.svg'];
const HEADERS = ['Name', 'Size', 'Date Modified', 'Downloads', 'SHA-256', 'Source', 'License'];
const SORT_KEYS = ['name', 'size', 'date', 'downloads', 'sha', 'source', 'license'];

// ---------- generic helpers ----------

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeExternalUrl(raw) {
  const value = String(raw == null ? '' : raw).trim();
  return /^https?:\/\/[^\s"'<>]+$/i.test(value) ? value : '';
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return i === 0 ? `${Math.round(n)} B` : `${n.toFixed(1)} ${units[i]}`;
}

const DATE_OPTS = {
  month: 'numeric',
  day: 'numeric',
  year: '2-digit',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
  timeZone: 'UTC',
};

function formatDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('en-US', DATE_OPTS) + ' UTC';
}

function timestamp(iso) {
  if (!iso) return 0;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 0 : d.getTime();
}

function toIso(iso) {
  const ts = timestamp(iso);
  return ts ? new Date(ts).toISOString() : '';
}

function sha256FromDigest(digest) {
  if (typeof digest !== 'string') return '';
  const match = digest.match(/(?:sha256:)?([a-fA-F0-9]{64})\b/);
  return match ? match[1].toLowerCase() : '';
}

function slugify(tag, used) {
  let s = String(tag || '').trim().replace(/\\/g, '/');
  s = s.replace(/[^A-Za-z0-9._ -]/g, '-');
  s = s.replace(/\.\.+/g, '.').replace(/-+/g, '-').replace(/^[.\-_]+|[.\-_]+$/g, '');
  if (!s) s = 'untitled';
  let candidate = s;
  let n = 2;
  while (used.has(candidate.toLowerCase())) candidate = `${s}-${n++}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

function nextLink(linkHeader) {
  if (!linkHeader) return null;
  for (const part of String(linkHeader).split(',')) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="next"/);
    if (match) return match[1];
  }
  return null;
}

function escapeXml(value) {
  return escapeHtml(value).replace(/&#39;/g, '&apos;');
}

function isPlainObject(value) {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function humanCount(n, singular, plural) {
  return `${Number(n).toLocaleString('en-US')} ${n === 1 ? singular : (plural || `${singular}s`)}`;
}

// ---------- configuration ----------

const DEFAULT_CONFIG = {
  name: 'OmHackz Mirror',
  location: 'CITY, COUNTRY',
  mainSite: 'https://omhackz.top',
  domain: '',
  repo: 'OmHackz/mirror',
  description: '',
  defaultLicense: '',
  defaultSource: '',
  folders: {},
};

function validateConfig(raw) {
  if (!isPlainObject(raw)) throw new Error('mirror.json must contain a JSON object');
  const config = Object.assign({}, DEFAULT_CONFIG, raw);
  for (const key of ['name', 'location', 'mainSite', 'domain', 'repo', 'description', 'defaultLicense', 'defaultSource']) {
    if (config[key] == null) config[key] = '';
    if (typeof config[key] !== 'string') throw new Error(`mirror.json: "${key}" must be a string`);
  }
  config.name = config.name.trim() || DEFAULT_CONFIG.name;
  config.location = config.location.trim();
  config.mainSite = config.mainSite.trim();
  config.domain = config.domain.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  config.repo = config.repo.trim();
  if (config.domain && !/^[A-Za-z0-9.-]+(?::\d+)?$/.test(config.domain)) {
    throw new Error(`mirror.json: "domain" is not a valid hostname: ${config.domain}`);
  }
  if (!isPlainObject(config.folders)) throw new Error('mirror.json: "folders" must be an object');
  for (const [key, folder] of Object.entries(config.folders)) {
    if (!isPlainObject(folder)) throw new Error(`mirror.json: folders["${key}"] must be an object`);
    for (const field of ['description', 'source', 'license']) {
      if (folder[field] != null && typeof folder[field] !== 'string') {
        throw new Error(`mirror.json: folders["${key}"].${field} must be a string`);
      }
    }
    if (folder.files != null) {
      if (!isPlainObject(folder.files)) throw new Error(`mirror.json: folders["${key}"].files must be an object`);
      for (const [fileName, file] of Object.entries(folder.files)) {
        if (!isPlainObject(file)) throw new Error(`mirror.json: folders["${key}"].files["${fileName}"] must be an object`);
        for (const field of ['description', 'source', 'license']) {
          if (file[field] != null && typeof file[field] !== 'string') {
            throw new Error(`mirror.json: folders["${key}"].files["${fileName}"].${field} must be a string`);
          }
        }
      }
    }
  }
  return config;
}

// ---------- GitHub API ----------

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function requestWithRetry(url, headers, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const sleep = options.sleep || defaultSleep;
  const retries = options.retries == null ? 3 : options.retries;
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetchImpl(url, { headers });
    } catch (err) {
      if (attempt >= retries) throw new Error(`Network error requesting ${url}: ${err.message}`);
      await sleep(500 * 2 ** attempt);
      continue;
    }
    if (res.ok) return res;

    const status = res.status;
    const remaining = res.headers && res.headers.get ? res.headers.get('x-ratelimit-remaining') : null;
    const retryAfter = res.headers && res.headers.get ? Number(res.headers.get('retry-after')) : NaN;
    if (status === 403 && remaining === '0') {
      const reset = Number(res.headers.get('x-ratelimit-reset'));
      const when = Number.isFinite(reset) && reset > 0 ? new Date(reset * 1000).toISOString() : 'later';
      throw new Error(
        `GitHub API rate limit exceeded for ${url} (resets ${when}). ` +
        'Set GITHUB_TOKEN (the workflow provides one automatically) or try again later.'
      );
    }
    const retryable = status === 429 || status >= 500 || (status === 403 && Number.isFinite(retryAfter) && retryAfter > 0);
    if (retryable && attempt < retries) {
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter, 30) * 1000
        : 500 * 2 ** attempt;
      await sleep(waitMs);
      continue;
    }
    const body = (await res.text()).slice(0, 300);
    throw new Error(`GitHub API returned ${status} ${res.statusText || ''} for ${url}: ${body}`.trim());
  }
}

async function fetchAllReleases(repo, token, options = {}) {
  const apiBase = String(options.apiBase || DEFAULT_API).replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl || fetch;
  const sleep = options.sleep || defaultSleep;
  const retries = options.retries == null ? 3 : options.retries;
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'OmHackz-Mirror-Builder',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const releases = [];
  const seen = new Set();
  let url = `${apiBase}/repos/${repo}/releases?per_page=100`;
  let pages = 0;

  while (url) {
    if (seen.has(url)) throw new Error(`Pagination loop detected at ${url}`);
    if (++pages > 100) throw new Error('Refusing to fetch more than 100 pages of releases');
    seen.add(url);

    const res = await requestWithRetry(url, headers, { fetchImpl, sleep, retries });
    let page;
    try {
      page = await res.json();
    } catch (err) {
      throw new Error(`Invalid JSON from GitHub API for ${url}: ${err.message}`);
    }
    if (!Array.isArray(page)) throw new Error(`Unexpected response from GitHub API for ${url} (expected an array)`);
    releases.push(...page);

    const link = res.headers && res.headers.get ? res.headers.get('link') : null;
    const next = nextLink(link);
    url = next ? new URL(next, url).toString() : null;
  }
  return releases;
}

// ---------- model ----------

function makeSource(raw, fallback) {
  const value = String(raw == null ? '' : raw).trim() || String(fallback || '').trim();
  if (!value) return { source: '', sourceRaw: '', sourceUrl: '' };
  const url = safeExternalUrl(value);
  let label = value;
  if (url) {
    try { label = new URL(value).hostname; } catch (err) { label = value; }
  }
  return { source: label, sourceRaw: value, sourceUrl: url };
}

function buildModel(config, releases, repo, options = {}) {
  const warnings = [];
  const usedSlugs = new Set();
  const folders = [];
  const searchIndex = [];
  const visible = releases.filter(r => r && !r.draft);
  const skippedDrafts = releases.length - visible.length;
  if (skippedDrafts > 0) warnings.push(`Skipped ${humanCount(skippedDrafts, 'draft release')}`);

  const usedFolderKeys = new Set();

  for (const release of visible) {
    const tag = String(release.tag_name || release.name || 'untitled');
    const slug = slugify(tag, usedSlugs);
    const fc = config.folders || {};
    const cfg = fc[tag] || fc[slug] || null;
    if (cfg) {
      usedFolderKeys.add(tag);
      usedFolderKeys.add(slug);
    }
    const cfgFolder = cfg || {};
    const fileOverrides = cfgFolder.files || {};
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const fallbackBase = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/`;

    const files = assets.map(asset => {
      const fileName = String(asset.name || 'unnamed');
      const override = fileOverrides[fileName] || {};
      const src = makeSource(
        override.source != null ? override.source : (cfgFolder.source != null ? cfgFolder.source : config.defaultSource),
        ''
      );
      const license = String(
        override.license != null ? override.license : (cfgFolder.license != null ? cfgFolder.license : (config.defaultLicense || ''))
      ).trim();
      const sha = sha256FromDigest(asset.digest);
      const iso = asset.updated_at || asset.created_at || '';
      const downloadUrl = safeExternalUrl(asset.browser_download_url) ||
        safeExternalUrl(fallbackBase + encodeURIComponent(fileName)) || '';
      const downloadsNum = Math.max(0, Number(asset.download_count) || 0);
      const sizeBytes = Math.max(0, Number(asset.size) || 0);
      return {
        kind: 'file',
        name: fileName,
        sortName: fileName.toLowerCase(),
        href: downloadUrl || '#',
        sizeBytes,
        size: formatSize(sizeBytes),
        iso: toIso(iso),
        date: formatDate(iso),
        dateTs: timestamp(iso),
        downloadsNum,
        downloads: downloadsNum.toLocaleString('en-US'),
        shaFull: sha,
        shaShort: sha ? sha.slice(0, 12) : '',
        source: src.source,
        sourceRaw: src.sourceRaw,
        sourceUrl: src.sourceUrl,
        license,
        searchExtra: override.description || '',
      };
    }).sort((a, b) => a.sortName.localeCompare(b.sortName, 'en'));

    const totalSize = files.reduce((sum, f) => sum + f.sizeBytes, 0);
    const totalDownloads = files.reduce((sum, f) => sum + f.downloadsNum, 0);
    const releaseDate = release.updated_at || release.published_at || '';
    const lastTs = files.reduce((max, f) => Math.max(max, f.dateTs), timestamp(releaseDate));
    const lastIso = lastTs ? new Date(lastTs).toISOString() : '';
    const folderSource = makeSource(cfgFolder.source != null ? cfgFolder.source : config.defaultSource, '');
    const description = String(
      cfgFolder.description != null ? cfgFolder.description : (release.body || '')
    ).trim();

    folders.push({
      kind: 'folder',
      slug,
      tag,
      description,
      count: files.length,
      files,
      name: `${slug}/`,
      sortName: slug.toLowerCase(),
      href: `${encodeURIComponent(slug)}/`,
      sizeBytes: totalSize,
      size: formatSize(totalSize),
      iso: lastIso,
      date: formatDate(lastIso),
      dateTs: lastTs,
      downloadsNum: totalDownloads,
      downloads: totalDownloads.toLocaleString('en-US'),
      shaFull: '',
      shaShort: '',
      source: folderSource.source,
      sourceRaw: folderSource.sourceRaw,
      sourceUrl: folderSource.sourceUrl,
      license: String(cfgFolder.license != null ? cfgFolder.license : (config.defaultLicense || '')).trim(),
    });
  }

  folders.sort((a, b) => a.sortName.localeCompare(b.sortName, 'en'));

  for (const [key, folder] of Object.entries(config.folders || {})) {
    if (!usedFolderKeys.has(key)) warnings.push(`mirror.json: folders["${key}"] does not match any published release`);
    for (const fileName of Object.keys(folder.files || {})) {
      const matched = folders.some(f => (f.tag === key || f.slug === key) && f.files.some(file => file.name === fileName));
      if (!matched) warnings.push(`mirror.json: folders["${key}"].files["${fileName}"] does not match any published asset`);
    }
  }

  for (const folder of folders) {
    const folderText = [folder.name, folder.tag, folder.description, folder.sourceRaw, folder.license].join(' ').toLowerCase();
    searchIndex.push({ html: renderRow(folder), text: folderText });
    for (const file of folder.files) {
      const text = [
        folder.name, file.name, folder.description, file.searchExtra,
        file.sourceRaw, file.license, file.shaFull,
      ].join(' ').toLowerCase();
      searchIndex.push({ html: renderRow(file), text });
    }
  }

  return { folders, searchIndex, warnings };
}

// ---------- rendering ----------

const FOLDER_ICON = '<svg class="icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path fill="#e8c95b" d="M1 2.5h5l1.5 1.5H15v9.5H1z"/><path fill="#f7dc7a" d="M1 5h14v8.5H1z"/></svg>';
const FILE_ICON = '<svg class="icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path fill="#cfcfcf" d="M3 1h7l3 3v11H3z"/><path fill="#888" d="M10 1v3h3"/></svg>';

function sourceCell(row) {
  if (row.sourceUrl) {
    return `<a href="${escapeHtml(row.sourceUrl)}" rel="noopener noreferrer" title="${escapeHtml(row.sourceRaw)}">${escapeHtml(row.source)}</a>`;
  }
  return row.source ? escapeHtml(row.source) : '-';
}

function renderRow(row) {
  const dateCell = row.iso
    ? `<time datetime="${escapeHtml(row.iso)}" title="${escapeHtml(row.iso)}">${escapeHtml(row.date)}</time>`
    : '-';
  const hashCell = row.shaFull
    ? `<span class="hash" data-copy="${escapeHtml(row.shaFull)}" title="Click to copy full SHA-256: ${escapeHtml(row.shaFull)}">${escapeHtml(row.shaShort)}</span>`
    : '-';
  const count = row.count != null ? ` <span class="muted">(${humanCount(row.count, 'file')})</span>` : '';
  const linkAttrs = row.kind === 'file'
    ? ` download="${escapeHtml(row.name)}" rel="noopener noreferrer"`
    : (row.description ? ` title="${escapeHtml(row.description)}"` : '');
  const nameCell = `${row.kind === 'folder' ? FOLDER_ICON : FILE_ICON}<a href="${escapeHtml(row.href)}"${linkAttrs}>${escapeHtml(row.name)}</a>${count}`;

  return '<tr' +
    ` data-kind="${row.kind}"` +
    ` data-name="${escapeHtml(row.sortName)}"` +
    ` data-size="${row.sizeBytes}"` +
    ` data-date="${row.dateTs}"` +
    ` data-downloads="${row.downloadsNum}"` +
    ` data-sha="${escapeHtml(row.shaFull || row.shaShort)}"` +
    ` data-source="${escapeHtml(row.source.toLowerCase())}"` +
    ` data-license="${escapeHtml(row.license.toLowerCase())}"` +
    '>' +
    `<td class="name">${nameCell}</td>` +
    `<td>${escapeHtml(row.size)}</td>` +
    `<td>${dateCell}</td>` +
    `<td>${escapeHtml(row.downloads)}</td>` +
    `<td>${hashCell}</td>` +
    `<td>${sourceCell(row)}</td>` +
    `<td>${row.license ? escapeHtml(row.license) : '-'}</td>` +
    '</tr>';
}

function renderTable(id, rows = []) {
  const thead = HEADERS.map((label, i) =>
    `<th scope="col" data-sort="${SORT_KEYS[i]}"${i === 0 ? ' aria-sort="ascending"' : ''}>${label}</th>`
  ).join('');
  const tbody = rows.map(renderRow).join('\n');
  return `<div class="table-wrap"${id === 'results' ? ' id="results-wrap" hidden' : ''}>
<table class="listing" id="${id}" aria-label="${id === 'results' ? 'Search results' : 'Directory listing'}">
<thead><tr>${thead}</tr></thead>
<tbody id="${id}-body">
${tbody}
</tbody>
</table>
</div>`;
}

function renderPage(config, opts) {
  const {
    prefix = '',
    heading,
    parentHtml = '',
    summary = '',
    description = '',
    rows = [],
    emptyNote = '',
    pageDescription = '',
    canonicalUrl = '',
    bodyHtml = '',
    showSearch = true,
    includeScripts = true,
  } = opts;

  const notes = description
    ? `<p class="description">${escapeHtml(description).replace(/\r?\n/g, '<br>')}</p>`
    : '';
  const noItems = rows.length === 0 && emptyNote
    ? `<p class="empty">${escapeHtml(emptyNote)}</p>`
    : '';
  const desc = pageDescription || `${config.name} — files hosted on GitHub Releases`;
  const canonical = canonicalUrl ? `\n<link rel="canonical" href="${escapeHtml(canonicalUrl)}">` : '';
  const ogUrl = canonicalUrl ? `\n<meta property="og:url" content="${escapeHtml(canonicalUrl)}">` : '';
  const searchForm = showSearch
    ? `<form class="meta js-only search-line" id="mirror-search-form" role="search">
<label for="mirror-search">Search:</label>
<input type="search" id="mirror-search" placeholder="All folders and files" autocomplete="off" spellcheck="false" aria-controls="listing results-wrap">
<button type="button" id="mirror-clear" hidden>Clear</button>
<span id="mirror-status" role="status" aria-live="polite"></span>
</form>
`
    : '';
  const scripts = includeScripts
    ? `<script src="${prefix}search.js"></script>
<script src="${prefix}mirror.js" defer></script>`
    : '';
  const skipLink = showSearch ? '<a class="skip" href="#listing">Skip to listing</a>\n' : '';
  const extraBody = bodyHtml || `${renderTable('listing', rows)}
${noItems}
<p class="meta scroll-hint">Swipe sideways to see all columns</p>
${renderTable('results')}
<p class="meta js-only" id="results-empty" hidden>No matching files or folders.</p>
<p class="meta js-only">Click a SHA-256 prefix to copy the full hash. File names download directly.</p>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(config.name)}</title>
<meta name="description" content="${escapeHtml(desc)}">
<meta name="theme-color" content="#121212">
<meta name="color-scheme" content="dark">
<link rel="icon" href="${prefix}favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${prefix}styles.css">${canonical}
<meta property="og:type" content="website">
<meta property="og:title" content="${escapeHtml(config.name)}">
<meta property="og:description" content="${escapeHtml(desc)}">${ogUrl}
</head>
<body>
${skipLink}<h1>${escapeHtml(config.name)}</h1>
<main>
<p class="heading">${heading}</p>
<hr>
${searchForm}${summary}
${notes}
${parentHtml}
${extraBody}
</main>
${scripts}
</body>
</html>
`;
}

function renderNotFound(config) {
  return renderPage(config, {
    prefix: '/',
    heading: '404 — Not found',
    pageDescription: `Page not found — ${config.name}`,
    showSearch: false,
    includeScripts: false,
    bodyHtml: '<p class="summary">The page you requested does not exist. <a href="/">Return to Index of /</a>.</p>',
  });
}

function renderSearchJs(searchIndex) {
  return 'window.MIRROR_INDEX = ' + JSON.stringify(searchIndex)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029') + ';\n';
}

function renderSitemap(config, folders) {
  const base = `https://${config.domain}/`;
  const body = folders.length
    ? `<url><loc>${escapeXml(base)}</loc></url>\n` + folders.map(f =>
      `<url><loc>${escapeXml(`${base}${encodeURIComponent(f.slug)}/`)}</loc>${f.iso ? `<lastmod>${escapeXml(f.iso.slice(0, 10))}</lastmod>` : ''}</url>`
    ).join('\n')
    : `<url><loc>${escapeXml(base)}</loc></url>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

// ---------- output ----------

function assertSafeOutDir(out) {
  const resolved = path.resolve(out);
  const parsed = path.parse(resolved);
  const norm = value => (process.platform === 'win32' ? value.toLowerCase() : value);
  const target = norm(resolved);
  const root = norm(ROOT);
  const blockedParts = resolved.split(path.sep).some(part => {
    const lower = part.toLowerCase();
    return lower === '.git' || lower === '.github';
  });
  if (
    target === root ||
    target === norm(parsed.root) ||
    target === norm(path.dirname(ROOT)) ||
    root.startsWith(target + path.sep) ||
    blockedParts
  ) {
    throw new Error(`Refusing to write output to unsafe directory: ${resolved}`);
  }
  return resolved;
}

function writeSite(config, model, outDir, nowIso) {
  const out = assertSafeOutDir(outDir);
  const { folders, searchIndex } = model;
  const rebuild = formatDate(nowIso);
  const base = config.domain ? `https://${config.domain}` : '';

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });

  for (const file of STATIC_FILES) {
    fs.copyFileSync(path.join(ROOT, file), path.join(out, file));
  }
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  if (config.domain) fs.writeFileSync(path.join(out, 'CNAME'), `${config.domain}\n`);

  const totalFiles = folders.reduce((n, f) => n + f.count, 0);
  const totalSize = folders.reduce((n, f) => n + f.sizeBytes, 0);
  const totalDownloads = folders.reduce((n, f) => n + f.downloadsNum, 0);

  const homeSummary = `<p class="summary">${humanCount(totalFiles, 'file')} · ${formatSize(totalSize)} · ${humanCount(totalDownloads, 'download')} · Last rebuild: ${escapeHtml(rebuild)}</p>`;
  const siteDescription = config.description
    ? `<p class="description">${escapeHtml(config.description).replace(/\r?\n/g, '<br>')}</p>`
    : '';
  const homeEmpty = folders.length === 0
    ? 'No releases published yet. Publish a release with file assets to populate this mirror.'
    : '';

  fs.writeFileSync(path.join(out, 'index.html'), renderPage(config, {
    prefix: '',
    heading: 'Index of /',
    summary: homeSummary + siteDescription,
    rows: folders,
    emptyNote: homeEmpty,
    pageDescription: config.description || `${config.name} — ${humanCount(totalFiles, 'file')} hosted on GitHub Releases`,
    canonicalUrl: base ? `${base}/` : '',
  }));

  for (const folder of folders) {
    const folderDir = path.join(out, folder.slug);
    fs.mkdirSync(folderDir, { recursive: true });
    const folderSummary = `<p class="summary">${humanCount(folder.count, 'file')} · ${folder.size} · ${humanCount(folder.downloadsNum, 'download')} · Updated ${escapeHtml(folder.date)}</p>`;
    const desc = folder.description
      ? folder.description.slice(0, 160)
      : `Download ${humanCount(folder.count, 'file')} from ${folder.name}.`;
    fs.writeFileSync(path.join(folderDir, 'index.html'), renderPage(config, {
      prefix: '../',
      heading: `Index of /${escapeHtml(folder.slug)}/`,
      parentHtml: `<p class="parent">${FOLDER_ICON}<a href="../">[parent directory]</a></p>`,
      summary: folderSummary,
      description: folder.description,
      rows: folder.files,
      emptyNote: 'This release has no file assets.',
      pageDescription: desc,
      canonicalUrl: base ? `${base}/${encodeURIComponent(folder.slug)}/` : '',
    }));
  }

  fs.writeFileSync(path.join(out, 'search.js'), renderSearchJs(searchIndex));
  fs.writeFileSync(path.join(out, '404.html'), renderNotFound(config));
  if (config.domain) {
    fs.writeFileSync(path.join(out, 'sitemap.xml'), renderSitemap(config, folders));
    fs.writeFileSync(path.join(out, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`);
  } else {
    fs.writeFileSync(path.join(out, 'robots.txt'), 'User-agent: *\nAllow: /\n');
  }

  return { out, totalFiles, totalSize, totalDownloads };
}

// ---------- CLI ----------

function usage() {
  return `OmHackz Mirror builder

Usage: node build.js [options]

Options:
  --repo owner/name     GitHub repository (default: GITHUB_REPOSITORY or mirror.json "repo")
  --out dir             Output directory (default: site)
  --input file.json     Read releases from a local JSON file instead of the GitHub API
  --api url             GitHub API base URL (default: ${DEFAULT_API})
  -h, --help            Show this help

Environment:
  GITHUB_TOKEN          Optional token for higher API rate limits (provided by GitHub Actions)
`;
}

function parseArgs(argv) {
  const opts = {};
  const valued = new Set(['repo', 'out', 'input', 'api']);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') { opts.help = true; continue; }
    if (arg.startsWith('--') && valued.has(arg.slice(2))) {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
      opts[arg.slice(2)] = value;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(usage());
    return;
  }

  const configPath = path.join(ROOT, 'mirror.json');
  if (!fs.existsSync(configPath)) throw new Error(`Missing ${configPath}`);
  const config = validateConfig(readJson(configPath));

  const repo = String(opts.repo || process.env.MIRROR_REPO || process.env.GITHUB_REPOSITORY || config.repo || '').trim();
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) {
    throw new Error('No repository specified. Set "repo" in mirror.json, GITHUB_REPOSITORY, or --repo owner/name');
  }
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
  const out = opts.out || process.env.MIRROR_OUT || 'site';

  let releases;
  if (opts.input) {
    const raw = readJson(path.resolve(ROOT, opts.input));
    releases = Array.isArray(raw) ? raw : (Array.isArray(raw.releases) ? raw.releases : null);
    if (!releases) throw new Error(`${opts.input}: expected an array of releases or { "releases": [...] }`);
    console.log(`Loaded ${releases.length} release(s) from ${opts.input}`);
  } else {
    releases = await fetchAllReleases(repo, token, { apiBase: opts.api || DEFAULT_API });
    console.log(`Fetched ${releases.length} release(s) from ${repo}`);
  }

  const model = buildModel(config, releases, repo);
  for (const warning of model.warnings) console.warn(`Warning: ${warning}`);

  const result = writeSite(config, model, out, new Date().toISOString());
  console.log(`Generated ${humanCount(model.folders.length, 'folder')}, ${humanCount(result.totalFiles, 'file')} (${formatSize(result.totalSize)}) in ${result.out}`);
}

if (require.main === module) {
  main().catch(err => {
    console.error(`Build failed: ${err.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  ROOT,
  DEFAULT_API,
  STATIC_FILES,
  HEADERS,
  SORT_KEYS,
  readJson,
  escapeHtml,
  safeExternalUrl,
  formatSize,
  formatDate,
  timestamp,
  toIso,
  sha256FromDigest,
  slugify,
  nextLink,
  escapeXml,
  validateConfig,
  requestWithRetry,
  fetchAllReleases,
  makeSource,
  buildModel,
  renderRow,
  renderTable,
  renderPage,
  renderNotFound,
  renderSearchJs,
  renderSitemap,
  assertSafeOutDir,
  writeSite,
  parseArgs,
  main,
};
