#!/usr/bin/env node
'use strict';

// Generates the static "OmHackz Mirror" directory listing from GitHub Releases.
// No dependencies: uses Node's built-in fetch/fs/path.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
let OUT = path.resolve(ROOT, process.env.MIRROR_OUT || 'site');

// ---------- small helpers ----------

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
  return /^https?:\/\/[^\s"'<>]+$/i.test(value) ? escapeHtml(value) : '';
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
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 0 : d.getTime();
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

function sourceCell(row) {
  if (row.sourceUrl) {
    return `<a href="${row.sourceUrl}" rel="noopener noreferrer" title="${escapeHtml(row.sourceRaw)}">${escapeHtml(row.source)}</a>`;
  }
  return row.source ? escapeHtml(row.source) : '-';
}

const FOLDER_ICON = '<svg class="icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path fill="#e8c95b" d="M1 2.5h5l1.5 1.5H15v9.5H1z"/><path fill="#f7dc7a" d="M1 5h14v8.5H1z"/></svg>';
const FILE_ICON = '<svg class="icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path fill="#cfcfcf" d="M3 1h7l3 3v11H3z"/><path fill="#888" d="M10 1v3h3"/></svg>';
const UP_ICON = '<svg class="icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path fill="#e8c95b" d="M1 2.5h5l1.5 1.5H15v9.5H1z"/><path fill="#f7dc7a" d="M1 5h14v8.5H1z"/></svg>';

function renderRow(row) {
  const dateCell = row.iso
    ? `<span title="${escapeHtml(row.iso)}">${escapeHtml(row.date)}</span>`
    : '-';
  const hashCell = row.shaFull
    ? `<span class="hash" data-copy="${escapeHtml(row.shaFull)}" title="Click to copy full SHA-256: ${escapeHtml(row.shaFull)}">${escapeHtml(row.shaShort)}</span>`
    : '-';
  const count = row.count != null ? ` <span class="muted">(${row.count} ${row.count === 1 ? 'file' : 'files'})</span>` : '';
  const nameCell = `${row.kind === 'folder' ? FOLDER_ICON : FILE_ICON}<a href="${row.href}">${escapeHtml(row.name)}</a>${count}`;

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

// ---------- GitHub API ----------

function nextLink(linkHeader) {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(',')) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="next"/);
    if (match) return match[1];
  }
  return null;
}

async function fetchAllReleases(repo, token, apiBase) {
  const releases = [];
  let url = `${apiBase}/repos/${repo}/releases?per_page=100`;
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'OmHackz-Mirror-Builder',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  while (url) {
    const res = await fetch(url, { headers });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 300);
      throw new Error(`GitHub API returned ${res.status} ${res.statusText} for ${url}: ${body}`);
    }
    const page = await res.json();
    if (!Array.isArray(page)) throw new Error('Unexpected response from GitHub API (expected an array)');
    releases.push(...page);
    url = nextLink(res.headers.get('link'));
  }
  return releases;
}

// ---------- model ----------

function makeSource(raw, fallback) {
  const value = String(raw == null ? '' : raw).trim();
  if (!value) return { source: fallback || '', sourceRaw: '', sourceUrl: '' };
  const url = safeExternalUrl(value);
  return {
    source: url ? new URL(value).hostname : value,
    sourceRaw: value,
    sourceUrl: url,
  };
}

function buildModel(config, releases) {
  const usedSlugs = new Set();
  const folders = [];
  const searchIndex = [];

  const visible = releases.filter(r => r && !r.draft);

  for (const release of visible) {
    const tag = String(release.tag_name || release.name || 'untitled');
    const slug = slugify(tag, usedSlugs);
    const cfg = (config.folders && (config.folders[tag] || config.folders[slug])) || {};
    const fileOverrides = (cfg && cfg.files) || {};
    const assets = Array.isArray(release.assets) ? release.assets : [];

    const files = assets.map(asset => {
      const override = fileOverrides[asset.name] || {};
      const src = makeSource(
        override.source != null ? override.source : (cfg.source != null ? cfg.source : config.defaultSource),
        ''
      );
      const sha = sha256FromDigest(asset.digest);
      const iso = asset.updated_at || asset.created_at || '';
      return {
        kind: 'file',
        name: String(asset.name || 'unnamed'),
        sortName: String(asset.name || 'unnamed').toLowerCase(),
        href: safeExternalUrl(asset.browser_download_url) || '#',
        sizeBytes: Number(asset.size) || 0,
        size: formatSize(Number(asset.size) || 0),
        iso: iso ? new Date(iso).toISOString() : '',
        date: formatDate(iso),
        dateTs: timestamp(iso),
        downloadsNum: Number(asset.download_count) || 0,
        downloads: (Number(asset.download_count) || 0).toLocaleString('en-US'),
        shaFull: sha,
        shaShort: sha ? sha.slice(0, 12) : '',
        source: src.source,
        sourceRaw: src.sourceRaw,
        sourceUrl: src.sourceUrl,
        license: String(override.license != null ? override.license : (cfg.license != null ? cfg.license : (config.defaultLicense || ''))).trim(),
        searchExtra: override.description || '',
      };
    }).sort((a, b) => a.sortName.localeCompare(b.sortName));

    const totalSize = files.reduce((sum, f) => sum + f.sizeBytes, 0);
    const totalDownloads = files.reduce((sum, f) => sum + f.downloadsNum, 0);
    const releaseDate = release.updated_at || release.published_at || '';
    const lastTs = Math.max(
      timestamp(releaseDate),
      ...files.map(f => f.dateTs)
    );
    const lastIso = lastTs ? new Date(lastTs).toISOString() : '';
    const folderSource = makeSource(cfg.source != null ? cfg.source : config.defaultSource, '');
    const description = (cfg.description != null ? cfg.description : (release.body || '')).trim();

    const folder = {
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
      license: String(cfg.license != null ? cfg.license : (config.defaultLicense || '')).trim(),
    };

    folders.push(folder);
  }

  folders.sort((a, b) => a.sortName.localeCompare(b.sortName));

  for (const folder of folders) {
    const folderText = [folder.name, folder.description, folder.sourceRaw, folder.license].join(' ').toLowerCase();
    searchIndex.push({ html: renderRow(folder), text: folderText });
    for (const file of folder.files) {
      const text = [
        folder.name, file.name, folder.description, file.searchExtra,
        file.sourceRaw, file.license, file.shaFull,
      ].join(' ').toLowerCase();
      searchIndex.push({ html: renderRow(file), text });
    }
  }

  return { folders, searchIndex };
}

// ---------- HTML pages ----------

const HEADERS = ['Name', 'Size', 'Date Modified', 'Downloads', 'SHA-256', 'Source', 'License'];
const SORT_KEYS = ['name', 'size', 'date', 'downloads', 'sha', 'source', 'license'];

function renderPage(config, opts) {
  const { prefix, heading, parentHtml, summary, description, rows, emptyNote } = opts;
  const thead = HEADERS.map((label, i) =>
    `<th data-sort="${SORT_KEYS[i]}"${i === 0 ? ' aria-sort="ascending"' : ''}>${label}</th>`
  ).join('');
  const tbody = rows.map(renderRow).join('\n');
  const notes = description
    ? `<p class="description">${escapeHtml(description).replace(/\r?\n/g, '<br>')}</p>`
    : '';
  const noItems = rows.length === 0
    ? `<p class="empty">${escapeHtml(emptyNote || 'No files or folders to list.')}</p>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(config.name)}</title>
<link rel="stylesheet" href="${prefix}styles.css">
</head>
<body>
<h1>${escapeHtml(config.name)}</h1>
<p class="meta">Maintained from ${escapeHtml(config.location)} · Files hosted on GitHub · <a href="${escapeHtml(config.mainSite)}">${escapeHtml(config.mainSite.replace(/^https?:\/\//, ''))}</a></p>
<main>
<p class="heading">Index of ${heading}</p>
<hr>
<p class="meta js-only search-line"><label for="mirror-search">Search:</label> <input type="search" id="mirror-search" placeholder="All folders and files" autocomplete="off" spellcheck="false"> <span id="mirror-status" role="status"></span></p>
${summary}
${notes}
${parentHtml}
<div class="table-wrap">
<table class="listing" id="listing">
<thead><tr>${thead}</tr></thead>
<tbody id="listing-body">
${tbody}
</tbody>
</table>
</div>
${noItems}
<p class="meta scroll-hint">Swipe sideways to see all columns</p>
<div class="table-wrap js-only" id="results-wrap" hidden>
<table class="listing" id="results">
<thead><tr>${thead}</tr></thead>
<tbody id="results-body"></tbody>
</table>
</div>
<p class="meta js-only">Click a SHA-256 prefix to copy the full hash.</p>
</main>
<script src="${prefix}search.js"></script>
<script src="${prefix}mirror.js" defer></script>
</body>
</html>
`;
}

// ---------- main ----------

async function main() {
  const config = Object.assign(
    {
      name: 'OmHackz Mirror',
      location: 'CITY, COUNTRY',
      mainSite: 'https://omhackz.top',
      domain: 'mirror.omhackz.top',
      repo: 'OmHackz/mirror',
      description: '',
      defaultLicense: '',
      folders: {},
    },
    readJson(path.join(ROOT, 'mirror.json'))
  );

  const args = process.argv.slice(2);
  const argValue = flag => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : null;
  };
  const repo = argValue('--repo') || process.env.MIRROR_REPO || process.env.GITHUB_REPOSITORY || config.repo;
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
  const input = argValue('--input');
  OUT = path.resolve(ROOT, argValue('--out') || process.env.MIRROR_OUT || 'site');

  let releases;
  if (input) {
    const raw = readJson(path.resolve(ROOT, input));
    releases = Array.isArray(raw) ? raw : (Array.isArray(raw.releases) ? raw.releases : []);
    console.log(`Loaded ${releases.length} release(s) from ${input}`);
  } else {
    if (!repo || !/^[^/\s]+\/[^/\s]+$/.test(repo)) {
      throw new Error('No repository specified. Set "repo" in mirror.json, GITHUB_REPOSITORY, or --repo owner/name');
    }
    releases = await fetchAllReleases(repo, token, argValue('--api') || 'https://api.github.com');
    console.log(`Fetched ${releases.length} release(s) from ${repo}`);
  }

  const { folders, searchIndex } = buildModel(config, releases);
  const rebuild = formatDate(new Date().toISOString());

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'styles.css'), path.join(OUT, 'styles.css'));
  fs.copyFileSync(path.join(ROOT, 'mirror.js'), path.join(OUT, 'mirror.js'));
  if (config.domain) fs.writeFileSync(path.join(OUT, 'CNAME'), `${config.domain}\n`);

  const totalFiles = folders.reduce((n, f) => n + f.count, 0);
  const totalSize = folders.reduce((n, f) => n + f.sizeBytes, 0);
  const totalDownloads = folders.reduce((n, f) => n + f.downloadsNum, 0);
  const emptyNote = folders.length === 0
    ? 'No releases published yet. Publish a release with file assets to populate this mirror.'
    : 'No files in this folder.';

  const homeSummary = `<p class="summary">Total: ${totalFiles.toLocaleString('en-US')} ${totalFiles === 1 ? 'file' : 'files'} · ${formatSize(totalSize)} · ${totalDownloads.toLocaleString('en-US')} downloads · Last rebuild: ${escapeHtml(rebuild)}</p>`;
  const siteDescription = config.description ? `<p class="description">${escapeHtml(config.description)}</p>` : '';

  fs.writeFileSync(path.join(OUT, 'index.html'), renderPage(config, {
    prefix: '',
    heading: '/',
    parentHtml: '',
    summary: homeSummary + siteDescription,
    description: '',
    rows: folders,
    emptyNote,
  }));

  for (const folder of folders) {
    const folderDir = path.join(OUT, folder.slug);
    fs.mkdirSync(folderDir, { recursive: true });
    const folderSummary = `<p class="summary">${folder.count} ${folder.count === 1 ? 'file' : 'files'} · ${folder.size} · ${folder.downloads} downloads · Updated ${escapeHtml(folder.date)}</p>`;
    fs.writeFileSync(path.join(folderDir, 'index.html'), renderPage(config, {
      prefix: '../',
      heading: `${escapeHtml(folder.slug)}/`,
      parentHtml: `<p class="parent">${UP_ICON}<a href="../">[parent directory]</a></p>`,
      summary: folderSummary,
      description: folder.description,
      rows: folder.files,
      emptyNote: 'This release has no file assets.',
    }));
  }

  const indexJson = JSON.stringify(searchIndex)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  fs.writeFileSync(path.join(OUT, 'search.js'), `window.MIRROR_INDEX = ${indexJson};\n`);

  console.log(`Generated ${folders.length} folder(s), ${totalFiles} file(s) in ${OUT}`);
}

main().catch(err => {
  console.error(`Build failed: ${err.message}`);
  process.exitCode = 1;
});
