'use strict';

// Run with: node --test test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const build = require('./build.js');

const ROOT = __dirname;
const BUILD_SCRIPT = path.join(ROOT, 'build.js');
const HEX_A = 'a'.repeat(64);
const HEX_B = 'b'.repeat(64);

function makeTempDir(prefix = 'omhackz-mirror-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function runCli(args) {
  return spawnSync(process.execPath, [BUILD_SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: Object.assign({}, process.env, { GITHUB_TOKEN: '', GH_TOKEN: '', MIRROR_REPO: '', MIRROR_OUT: '' }),
  });
}

function mockResponse(status, body, headers = {}) {
  const lower = {};
  for (const [key, value] of Object.entries(headers)) lower[key.toLowerCase()] = String(value);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : status === 404 ? 'Not Found' : 'Error',
    headers: { get: name => lower[String(name).toLowerCase()] ?? null },
    async json() {
      if (typeof body === 'string') return JSON.parse(body);
      return body;
    },
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

const BASE_CONFIG = build.validateConfig({
  name: 'Test Mirror',
  location: 'Karimpur, India',
  mainSite: 'https://omhackz.top',
  domain: 'mirror.example.test',
  repo: 'OmHackz/mirror',
  defaultLicense: 'MIT',
  defaultSource: 'https://default.example/',
  folders: {},
});

// ---------- helpers ----------

test('formatSize handles bytes, units, and invalid values', () => {
  assert.equal(build.formatSize(0), '0 B');
  assert.equal(build.formatSize(10), '10 B');
  assert.equal(build.formatSize(1024), '1.0 KB');
  assert.equal(build.formatSize(1536), '1.5 KB');
  assert.equal(build.formatSize(1048576), '1.0 MB');
  assert.equal(build.formatSize(3 * 1024 ** 3), '3.0 GB');
  assert.equal(build.formatSize(1024 ** 4), '1.0 TB');
  assert.equal(build.formatSize(-5), '0 B');
  assert.equal(build.formatSize(NaN), '0 B');
  assert.equal(build.formatSize(undefined), '0 B');
});

test('sha256FromDigest extracts 64 hex characters only', () => {
  assert.equal(build.sha256FromDigest(`sha256:${HEX_A}`), HEX_A);
  assert.equal(build.sha256FromDigest(`SHA256:${HEX_A.toUpperCase()}`), HEX_A);
  assert.equal(build.sha256FromDigest(HEX_B), HEX_B);
  assert.equal(build.sha256FromDigest('sha256:abc'), '');
  assert.equal(build.sha256FromDigest('md5:deadbeef'), '');
  assert.equal(build.sha256FromDigest(null), '');
  assert.equal(build.sha256FromDigest(undefined), '');
});

test('slugify produces flat safe folder names and avoids collisions', () => {
  const used = new Set();
  assert.equal(build.slugify('v1.2.3', used), 'v1.2.3');
  assert.equal(build.slugify('tools/v2', used), 'tools-v2');
  assert.equal(build.slugify('..hidden', used), 'hidden');
  assert.equal(build.slugify('../../etc/passwd', used), 'etc-passwd');
  assert.equal(build.slugify('日本語', used), 'untitled');
  assert.equal(build.slugify('???', used), 'untitled-2');
  assert.equal(build.slugify('Foo', used), 'Foo');
  assert.equal(build.slugify('foo', used), 'foo-2');
  assert.equal(build.slugify('foo', used), 'foo-3');
  assert.equal(build.slugify('', used), 'untitled-3');
  for (const slug of used) {
    assert.ok(!slug.includes('/') && !slug.includes('\\'));
    assert.ok(!slug.startsWith('.'));
  }
});

test('nextLink finds rel="next" in Link headers', () => {
  assert.equal(build.nextLink(''), null);
  assert.equal(build.nextLink(undefined), null);
  assert.equal(
    build.nextLink('<https://api.github.com/repos/o/r/releases?page=2>; rel="next", <https://api.github.com/repos/o/r/releases?page=5>; rel="last"'),
    'https://api.github.com/repos/o/r/releases?page=2'
  );
  assert.equal(
    build.nextLink('<https://api.github.com/repos/o/r/releases?page=1>; rel="prev"'),
    null
  );
});

test('escapeHtml and escapeXml escape markup characters', () => {
  assert.equal(build.escapeHtml(`<a href="x">Tom & 'Jerry'</a>`), '&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt;');
  assert.equal(build.escapeXml(`<a>Tom & 'Jerry'</a>`), '&lt;a&gt;Tom &amp; &apos;Jerry&apos;&lt;/a&gt;');
  assert.equal(build.escapeHtml(null), '');
});

test('safeExternalUrl accepts only http(s) URLs and returns raw text', () => {
  assert.equal(build.safeExternalUrl('https://example.com/a?x=1&y=2'), 'https://example.com/a?x=1&y=2');
  assert.equal(build.safeExternalUrl('  http://example.com  '), 'http://example.com');
  assert.equal(build.safeExternalUrl('javascript:alert(1)'), '');
  assert.equal(build.safeExternalUrl('data:text/html,hi'), '');
  assert.equal(build.safeExternalUrl('https://example.com/" onmouseover="x'), '');
  assert.equal(build.safeExternalUrl(''), '');
  assert.equal(build.safeExternalUrl(null), '');
});

test('formatDate, timestamp, and toIso tolerate invalid inputs', () => {
  assert.equal(build.timestamp(''), 0);
  assert.equal(build.timestamp('not a date'), 0);
  assert.equal(build.timestamp('2026-01-06T15:30:00Z'), Date.UTC(2026, 0, 6, 15, 30, 0));
  assert.equal(build.toIso('not a date'), '');
  assert.equal(build.toIso(''), '');
  assert.equal(build.toIso('2026-01-06T15:30:00Z'), '2026-01-06T15:30:00.000Z');
  assert.equal(build.formatDate('not a date'), '-');
  assert.match(build.formatDate('2026-01-06T15:30:00Z'), /^1\/6\/26, 3:30:00 PM UTC$/);
});

test('validateConfig validates types and normalizes fields', () => {
  const config = build.validateConfig({ domain: 'https://Mirror.Example.test///', location: ' Karimpur, India ' });
  assert.equal(config.name, 'OmHackz Mirror');
  assert.equal(config.location, 'Karimpur, India');
  assert.equal(config.domain, 'Mirror.Example.test');
  assert.equal(config.mainSite, 'https://omhackz.top');
  assert.equal(config.repo, 'OmHackz/mirror');

  assert.throws(() => build.validateConfig(null), /JSON object/);
  assert.throws(() => build.validateConfig([]), /JSON object/);
  assert.throws(() => build.validateConfig({ name: 5 }), /"name" must be a string/);
  assert.throws(() => build.validateConfig({ domain: 'bad domain' }), /not a valid hostname/);
  assert.throws(() => build.validateConfig({ domain: 'evil.com/path' }), /not a valid hostname/);
  assert.throws(() => build.validateConfig({ folders: [] }), /"folders" must be an object/);
  assert.throws(() => build.validateConfig({ folders: { tools: 'nope' } }), /folders\["tools"\] must be an object/);
  assert.throws(() => build.validateConfig({ folders: { tools: { description: 1 } } }), /folders\["tools"\]\.description must be a string/);
  assert.throws(() => build.validateConfig({ folders: { tools: { files: [] } } }), /folders\["tools"\]\.files must be an object/);
  assert.throws(() => build.validateConfig({ folders: { tools: { files: { 'a.zip': 'x' } } } }), /files\["a.zip"\] must be an object/);
  assert.throws(() => build.validateConfig({ folders: { tools: { files: { 'a.zip': { license: 2 } } } } }), /files\["a.zip"\]\.license must be a string/);
});

test('assertSafeOutDir blocks repo root, ancestors, and protected directories', () => {
  assert.equal(build.assertSafeOutDir(path.join(ROOT, 'site')), path.join(ROOT, 'site'));
  assert.ok(build.assertSafeOutDir(path.join(os.tmpdir(), 'omhackz-out')));
  assert.throws(() => build.assertSafeOutDir(ROOT), /unsafe directory/);
  assert.throws(() => build.assertSafeOutDir(path.dirname(ROOT)), /unsafe directory/);
  assert.throws(() => build.assertSafeOutDir(path.parse(ROOT).root), /unsafe directory/);
  assert.throws(() => build.assertSafeOutDir(path.join(ROOT, '.git')), /unsafe directory/);
  assert.throws(() => build.assertSafeOutDir(path.join(ROOT, '.github', 'pages')), /unsafe directory/);
});

test('parseArgs handles valid and invalid flags', () => {
  assert.deepEqual(build.parseArgs(['--repo', 'o/r', '--out', 'dist', '--input', 'x.json', '--api', 'http://x']), {
    repo: 'o/r', out: 'dist', input: 'x.json', api: 'http://x',
  });
  assert.deepEqual(build.parseArgs(['--help']), { help: true });
  assert.throws(() => build.parseArgs(['--nope']), /Unknown argument/);
  assert.throws(() => build.parseArgs(['--out']), /Missing value/);
  assert.throws(() => build.parseArgs(['--out', '--repo', 'o/r']), /Missing value/);
});

// ---------- API fetch + retries ----------

test('requestWithRetry retries 5xx, 429, and network failures', async () => {
  const sleeps = [];
  const sleep = ms => { sleeps.push(ms); return Promise.resolve(); };
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    if (calls === 1) throw new Error('socket hang up');
    if (calls === 2) return mockResponse(500, 'oops');
    return mockResponse(200, { ok: true });
  };
  const res = await build.requestWithRetry('https://api.test/x', {}, { fetchImpl, sleep, retries: 3 });
  assert.equal(res.status, 200);
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [500, 1000]);
});

test('requestWithRetry honors Retry-After and gives up after retries', async () => {
  const sleeps = [];
  const sleep = ms => { sleeps.push(ms); return Promise.resolve(); };
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    if (calls === 1) return mockResponse(429, 'slow down', { 'Retry-After': '2' });
    return mockResponse(200, []);
  };
  const res = await build.requestWithRetry('https://api.test/x', {}, { fetchImpl, sleep, retries: 2 });
  assert.equal(res.status, 200);
  assert.deepEqual(sleeps, [2000]);

  const failing = async () => mockResponse(503, 'down');
  await assert.rejects(
    () => build.requestWithRetry('https://api.test/x', {}, { fetchImpl: failing, sleep, retries: 1 }),
    /returned 503/
  );
  assert.deepEqual(sleeps, [2000, 500]);
});

test('requestWithRetry reports rate limits and 404 details without retrying', async () => {
  const sleeps = [];
  const sleep = ms => { sleeps.push(ms); return Promise.resolve(); };
  let calls = 0;
  const limited = async () => {
    calls++;
    return mockResponse(403, 'rate limited', {
      'x-ratelimit-remaining': '0',
      'x-ratelimit-reset': '1767225600',
    });
  };
  await assert.rejects(
    () => build.requestWithRetry('https://api.test/x', {}, { fetchImpl: limited, sleep }),
    /rate limit exceeded.*2026-01-01T00:00:00\.000Z/
  );
  assert.equal(calls, 1);
  assert.deepEqual(sleeps, []);

  await assert.rejects(
    () => build.requestWithRetry('https://api.test/x', {}, {
      fetchImpl: async () => mockResponse(404, '{"message":"Not Found"}'),
      sleep,
    }),
    /returned 404 Not Found.*Not Found/
  );
});

test('fetchAllReleases follows Link pagination and sends auth headers', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init.headers });
    if (url.endsWith('per_page=100')) {
      return mockResponse(200, [{ tag_name: 'one' }], {
        link: '<https://api.github.com/repos/o/r/releases?page=2>; rel="next"',
      });
    }
    return mockResponse(200, [{ tag_name: 'two' }]);
  };
  const releases = await build.fetchAllReleases('o/r', 'tok', { fetchImpl, sleep: async () => {} });
  assert.deepEqual(releases.map(r => r.tag_name), ['one', 'two']);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://api.github.com/repos/o/r/releases?per_page=100');
  assert.equal(calls[0].headers.Authorization, 'Bearer tok');
  assert.equal(calls[0].headers.Accept, 'application/vnd.github+json');
  assert.equal(calls[0].headers['X-GitHub-Api-Version'], '2022-11-28');
});

test('fetchAllReleases supports custom API base and optional token', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init.headers });
    return mockResponse(200, []);
  };
  await build.fetchAllReleases('o/r', '', { apiBase: 'http://127.0.0.1:9999/', fetchImpl });
  assert.equal(calls[0].url, 'http://127.0.0.1:9999/repos/o/r/releases?per_page=100');
  assert.equal('Authorization' in calls[0].headers, false);
});

test('fetchAllReleases detects pagination loops and bad payloads', async () => {
  let calls = 0;
  const loopFetch = async url => {
    calls++;
    return mockResponse(200, [{ tag_name: String(calls) }], {
      link: '<https://api.github.com/repos/o/r/releases?page=1>; rel="next"',
    });
  };
  await assert.rejects(
    () => build.fetchAllReleases('o/r', '', { fetchImpl: loopFetch, sleep: async () => {} }),
    /Pagination loop detected/
  );

  await assert.rejects(
    () => build.fetchAllReleases('o/r', '', {
      fetchImpl: async () => mockResponse(200, 'not json'),
      sleep: async () => {},
    }),
    /Invalid JSON/
  );
  await assert.rejects(
    () => build.fetchAllReleases('o/r', '', {
      fetchImpl: async () => mockResponse(200, { message: 'nope' }),
      sleep: async () => {},
    }),
    /expected an array/
  );
});

// ---------- model ----------

function sampleReleases() {
  return [
    {
      tag_name: 'tools/v1',
      draft: false,
      body: '  Release <script>alert(1)</script> notes\nSecond line  ',
      updated_at: '2026-05-02T10:00:00Z',
      published_at: '2026-05-01T10:00:00Z',
      assets: [
        {
          name: 'b.zip',
          size: 2048,
          download_count: 5,
          updated_at: '2026-05-02T12:00:00Z',
          digest: `sha256:${HEX_A}`,
          browser_download_url: 'https://github.com/OmHackz/mirror/releases/download/tools%2Fv1/b.zip',
        },
        {
          name: 'a.txt',
          size: 1000,
          download_count: 2,
          created_at: '2026-04-30T09:00:00Z',
          updated_at: '',
          digest: `SHA256:${HEX_B.toUpperCase()}`,
          browser_download_url: 'https://example.com/a.txt?x=1&y=2',
        },
        {
          name: '<evil>.bin',
          size: 10,
          download_count: 0,
          updated_at: 'not-a-date',
          browser_download_url: 'javascript:alert(1)',
        },
      ],
    },
    {
      tag_name: 'empty-folder',
      draft: false,
      body: '',
      published_at: '2026-06-01T00:00:00Z',
      assets: [],
    },
    {
      tag_name: 'hidden-draft',
      draft: true,
      assets: [{ name: 'secret.zip', size: 1 }],
    },
    {
      tag_name: 'tools/v1',
      draft: false,
      published_at: '2026-03-01T00:00:00Z',
      assets: [],
    },
  ];
}

test('buildModel skips drafts, aggregates totals, and escapes nothing prematurely', () => {
  const config = build.validateConfig({
    name: 'Test',
    location: 'X',
    mainSite: 'https://omhackz.top',
    domain: 'mirror.example.test',
    defaultLicense: 'MIT',
    defaultSource: 'https://default.example/',
    folders: {},
  });
  const model = build.buildModel(config, sampleReleases(), 'OmHackz/mirror');
  assert.deepEqual(model.folders.map(f => f.slug), ['empty-folder', 'tools-v1', 'tools-v1-2']);
  assert.ok(model.warnings.some(w => /Skipped 1 draft release/.test(w)));
  assert.ok(!model.searchIndex.some(entry => /hidden-draft|secret\.zip/.test(entry.text)));

  const folder = model.folders.find(f => f.slug === 'tools-v1');
  assert.equal(folder.tag, 'tools/v1');
  assert.equal(folder.name, 'tools-v1/');
  assert.equal(folder.href, 'tools-v1/');
  assert.equal(folder.count, 3);
  assert.equal(folder.sizeBytes, 3058);
  assert.equal(folder.size, '3.0 KB');
  assert.equal(folder.downloadsNum, 7);
  assert.equal(folder.downloads, '7');
  assert.equal(folder.iso, '2026-05-02T12:00:00.000Z');
  assert.equal(folder.description, 'Release <script>alert(1)</script> notes\nSecond line');
  assert.equal(folder.source, 'default.example');
  assert.equal(folder.license, 'MIT');
  assert.deepEqual(folder.files.map(f => f.name), ['<evil>.bin', 'a.txt', 'b.zip']);

  const evil = folder.files.find(f => f.name === '<evil>.bin');
  assert.equal(evil.href, 'https://github.com/OmHackz/mirror/releases/download/tools%2Fv1/%3Cevil%3E.bin');
  assert.equal(evil.shaFull, '');
  assert.equal(evil.iso, '');
  assert.equal(evil.dateTs, 0);

  const a = folder.files.find(f => f.name === 'a.txt');
  assert.equal(a.href, 'https://example.com/a.txt?x=1&y=2');
  assert.equal(a.shaFull, HEX_B);
  assert.equal(a.shaShort, HEX_B.slice(0, 12));
  assert.equal(a.iso, '2026-04-30T09:00:00.000Z');
  assert.equal(a.dateTs, Date.UTC(2026, 3, 30, 9, 0, 0));

  const empty = model.folders.find(f => f.slug === 'empty-folder');
  assert.equal(empty.count, 0);
  assert.equal(empty.sizeBytes, 0);
  assert.equal(empty.iso, '2026-06-01T00:00:00.000Z');
  assert.equal(empty.href, 'empty-folder/');

  const duplicate = model.folders.find(f => f.slug === 'tools-v1-2');
  assert.equal(duplicate.iso, '2026-03-01T00:00:00.000Z');
});

test('buildModel applies folder and file overrides with inheritance and warnings', () => {
  const config = build.validateConfig({
    name: 'Test',
    location: 'X',
    mainSite: 'https://omhackz.top',
    domain: 'mirror.example.test',
    defaultLicense: 'MIT',
    defaultSource: 'https://default.example/',
    folders: {
      'tools-v1': {
        description: 'Override description',
        source: 'https://example.org/upstream?x=1&y=2',
        license: 'Apache-2.0',
        files: {
          'b.zip': { description: 'SearchNeedle', license: 'GPL-3.0', source: 'Plain Source Text' },
          'a.txt': { license: '' },
          'missing.zip': { license: 'MIT' },
        },
      },
      ghost: { description: 'No release' },
    },
  });
  const model = build.buildModel(config, sampleReleases(), 'OmHackz/mirror');
  const folder = model.folders.find(f => f.slug === 'tools-v1');
  assert.equal(folder.description, 'Override description');
  assert.equal(folder.source, 'example.org');
  assert.equal(folder.sourceRaw, 'https://example.org/upstream?x=1&y=2');
  assert.equal(folder.sourceUrl, 'https://example.org/upstream?x=1&y=2');
  assert.equal(folder.license, 'Apache-2.0');

  const b = folder.files.find(f => f.name === 'b.zip');
  assert.equal(b.source, 'Plain Source Text');
  assert.equal(b.sourceUrl, '');
  assert.equal(b.license, 'GPL-3.0');
  assert.equal(b.searchExtra, 'SearchNeedle');

  const a = folder.files.find(f => f.name === 'a.txt');
  assert.equal(a.source, 'example.org');
  assert.equal(a.license, '');

  const evil = folder.files.find(f => f.name === '<evil>.bin');
  assert.equal(evil.source, 'example.org');
  assert.equal(evil.license, 'Apache-2.0');

  assert.ok(model.warnings.some(w => /folders\["ghost"\] does not match any published release/.test(w)));
  assert.ok(model.warnings.some(w => /folders\["tools-v1"\]\.files\["missing\.zip"\] does not match any published asset/.test(w)));

  const searchable = model.searchIndex.find(entry => entry.text.includes('searchneedle'));
  assert.ok(searchable);
  assert.match(searchable.html, /b\.zip/);
  assert.ok(model.searchIndex.some(entry => entry.html.includes('tools-v1/')));
  // Overrides flow into the search index (escaped later by renderSearchJs).
  assert.ok(model.searchIndex.some(entry => entry.text.includes('override description')));
});

test('buildModel matches folder config keyed by tag or safe slug', () => {
  const byTag = build.validateConfig({
    name: 'T', location: 'L', mainSite: '', domain: '', repo: 'o/r',
    folders: { 'tools/v1': { license: 'MIT' } },
  });
  const m1 = build.buildModel(byTag, sampleReleases(), 'o/r');
  assert.equal(m1.folders.find(f => f.tag === 'tools/v1').license, 'MIT');
  assert.equal(m1.warnings.some(w => /tools\/v1.*does not match/.test(w)), false);

  const bySlug = build.validateConfig({
    name: 'T', location: 'L', mainSite: '', domain: '', repo: 'o/r',
    folders: { 'tools-v1': { license: 'BSD' } },
  });
  const m2 = build.buildModel(bySlug, sampleReleases(), 'o/r');
  assert.equal(m2.folders.find(f => f.slug === 'tools-v1').license, 'BSD');
  assert.equal(m2.warnings.length, 1); // only the skipped draft
});

test('buildModel handles an empty release list', () => {
  const model = build.buildModel(BASE_CONFIG, [], 'OmHackz/mirror');
  assert.deepEqual(model.folders, []);
  assert.deepEqual(model.searchIndex, []);
  assert.deepEqual(model.warnings, []);
});

// ---------- rendering ----------

test('renderRow renders direct download links, hashes, dates, and source cells safely', () => {
  const config = build.validateConfig({
    name: 'Test', location: 'X', mainSite: '', domain: '', repo: 'o/r',
    defaultLicense: 'MIT',
    folders: {},
  });
  const model = build.buildModel(config, sampleReleases(), 'o/r');
  const folder = model.folders.find(f => f.slug === 'tools-v1');
  const b = folder.files.find(f => f.name === 'b.zip');
  const a = folder.files.find(f => f.name === 'a.txt');
  const evil = folder.files.find(f => f.name === '<evil>.bin');

  const bRow = build.renderRow(b);
  assert.match(bRow, /<a href="https:\/\/github\.com\/OmHackz\/mirror\/releases\/download\/tools%2Fv1\/b\.zip" download="b\.zip" rel="noopener noreferrer">b\.zip<\/a>/);
  assert.match(bRow, new RegExp(`data-copy="${HEX_A}"`));
  assert.match(bRow, /title="Click to copy full SHA-256: a{64}">a{12}<\/span>/);
  assert.match(bRow, /<time datetime="2026-05-02T12:00:00\.000Z" title="2026-05-02T12:00:00\.000Z">/);
  assert.match(bRow, /data-size="2048"/);
  assert.match(bRow, /data-downloads="5"/);
  assert.match(bRow, /<td>MIT<\/td><\/tr>$/);

  const aRow = build.renderRow(a);
  assert.match(aRow, /href="https:\/\/example\.com\/a\.txt\?x=1&amp;y=2"/);
  assert.match(aRow, /download="a\.txt"/);

  const evilRow = build.renderRow(evil);
  assert.match(evilRow, /download="&lt;evil&gt;\.bin"/);
  assert.match(evilRow, /&lt;evil&gt;\.bin<\/a>/);
  assert.ok(!evilRow.includes('<evil>'));
  assert.ok(!evilRow.includes('javascript:'));
  assert.match(evilRow, /<td>10 B<\/td><td>-<\/td><td>0<\/td><td>-<\/td><td>-<\/td><td>MIT<\/td><\/tr>$/);

  const folderRow = build.renderRow(folder);
  assert.match(folderRow, /<a href="tools-v1\/" title="Release &lt;script&gt;alert\(1\)&lt;\/script&gt; notes\nSecond line">tools-v1\/<\/a>/);
  assert.match(folderRow, /\(3 files\)/);
  assert.ok(!folderRow.includes(' download="'));
});

test('renderRow with source URL escapes ampersands in href and title', () => {
  const row = {
    kind: 'file', name: 'x.zip', sortName: 'x.zip', href: 'https://example.com/x.zip?a=1&b=2',
    sizeBytes: 1, size: '1 B', iso: '', date: '-', dateTs: 0, downloadsNum: 0, downloads: '0',
    shaFull: '', shaShort: '', source: 'example.com', sourceRaw: 'https://example.com/?a=1&b=2',
    sourceUrl: 'https://example.com/?a=1&b=2', license: '',
  };
  const html = build.renderRow(row);
  assert.match(html, /href="https:\/\/example\.com\/x\.zip\?a=1&amp;b=2"/);
  assert.match(html, /<a href="https:\/\/example\.com\/\?a=1&amp;b=2" rel="noopener noreferrer" title="https:\/\/example\.com\/\?a=1&amp;b=2">example\.com<\/a>/);
});

test('renderSearchJs escapes script-breaking characters', () => {
  const out = build.renderSearchJs([{ html: '</script><img src=x>', text: 'a & b < c > d \u2028 \u2029' }]);
  assert.ok(!out.includes('</script>'));
  assert.ok(!out.includes('<img'));
  assert.match(out, /\\u003c\/script\\u003e\\u003cimg src=x\\u003e/);
  assert.match(out, /\\u003c/);
  assert.match(out, /\\u003e/);
  assert.match(out, /\\u0026/);
  assert.ok(out.includes('\\u2028'));
  assert.ok(out.includes('\\u2029'));
  assert.ok(out.startsWith('window.MIRROR_INDEX = '));
  const parsed = JSON.parse(out.slice('window.MIRROR_INDEX = '.length).replace(/;\s*$/, ''));
  assert.equal(parsed[0].html, '</script><img src=x>');
});

test('renderPage puts rows in the static table and keeps search/results hidden', () => {
  const model = build.buildModel(BASE_CONFIG, sampleReleases(), 'OmHackz/mirror');
  const html = build.renderPage(BASE_CONFIG, {
    heading: 'Index of /',
    summary: '<p class="summary">3 files</p>',
    rows: model.folders,
  });
  const listingBody = html.split('<tbody id="listing-body">')[1].split('</tbody>')[0];
  assert.match(listingBody, /empty-folder\//);
  assert.match(listingBody, /tools-v1\//);
  assert.match(html, /<div class="table-wrap" id="results-wrap" hidden>/);
  assert.match(html, /<form class="meta js-only search-line" id="mirror-search-form"/);
  assert.match(html, /<link rel="icon" href="favicon\.svg" type="image\/svg\+xml">/);
  assert.match(html, /<script src="search\.js"><\/script>/);
  assert.match(html, /<script src="mirror\.js" defer><\/script>/);
});

test('renderNotFound has no search or scripts and uses root-relative assets', () => {
  const html = build.renderNotFound(BASE_CONFIG);
  assert.match(html, /404 — Not found/);
  assert.match(html, /href="\/styles\.css"/);
  assert.match(html, /href="\/favicon\.svg"/);
  assert.match(html, /Return to Index of \//);
  assert.ok(!html.includes('mirror-search-form'));
  assert.ok(!html.includes('<script'));
  assert.ok(!html.includes('search.js'));
});

test('renderSitemap lists home and folder URLs with lastmod', () => {
  const model = build.buildModel(BASE_CONFIG, sampleReleases(), 'OmHackz/mirror');
  const xml = build.renderSitemap(BASE_CONFIG, model.folders);
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<loc>https:\/\/mirror\.example\.test\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/mirror\.example\.test\/empty-folder\/<\/loc><lastmod>2026-06-01<\/lastmod>/);
  assert.match(xml, /<loc>https:\/\/mirror\.example\.test\/tools-v1\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/mirror\.example\.test\/tools-v1-2\/<\/loc>/);
  assert.ok(!xml.includes('hidden-draft'));
});

// ---------- writeSite with custom config ----------

test('writeSite generates every file with overrides, escaping, and unambiguous warnings', () => {
  const out = makeTempDir();
  try {
    const config = build.validateConfig({
      name: 'OM <Mirror> & Co',
      location: 'Karimpur, India',
      mainSite: 'https://omhackz.top/?a=1&b=2',
      domain: 'mirror.example.test',
      repo: 'OmHackz/mirror',
      description: 'Site <b>description</b>\nline two',
      defaultLicense: 'MIT',
      folders: {
        'tools-v1': {
          description: 'Override <b>desc</b>\nsecond line',
          source: 'https://example.org/src?a=1&b=2',
          license: 'Apache-2.0',
          files: {
            'b.zip': { description: 'NeedleToken', license: 'GPL-3.0' },
            'missing.zip': { license: 'MIT' },
          },
        },
      },
    });
    const model = build.buildModel(config, sampleReleases(), 'OmHackz/mirror');
    const result = build.writeSite(config, model, out, '2026-12-31T12:00:00.000Z');
    assert.equal(result.totalFiles, 3);
    assert.equal(result.totalSize, 3058);
    assert.equal(result.totalDownloads, 7);

    for (const file of ['index.html', '404.html', 'search.js', '.nojekyll', 'CNAME', 'sitemap.xml', 'robots.txt', 'styles.css', 'mirror.js', 'favicon.svg', 'tools-v1/index.html', 'empty-folder/index.html', 'tools-v1-2/index.html']) {
      assert.ok(fs.existsSync(path.join(out, file)), `missing ${file}`);
    }
    assert.ok(!fs.existsSync(path.join(out, 'hidden-draft')));

    const index = read(path.join(out, 'index.html'));
    assert.match(index, /<title>OM &lt;Mirror&gt; &amp; Co<\/title>/);
    assert.ok(!index.includes('Maintained from'));
    assert.ok(!index.includes('https://omhackz.top/?a=1&amp;b=2'));
    assert.match(index, /Site &lt;b&gt;description&lt;\/b&gt;<br>line two/);
    assert.match(index, /3 files · 3\.0 KB · 7 downloads · Last rebuild: 12\/31\/26, 12:00:00 PM UTC/);
    assert.match(index, /<link rel="canonical" href="https:\/\/mirror\.example\.test\/">/);
    assert.match(index, /<meta property="og:url" content="https:\/\/mirror\.example\.test\/">/);
    assert.match(index, /empty-folder\/.*tools-v1\//s);
    assert.match(index, /title="Override &lt;b&gt;desc&lt;\/b&gt;\nsecond line"/);

    const folder = read(path.join(out, 'tools-v1', 'index.html'));
    assert.match(folder, /Index of \/tools-v1\//);
    assert.match(folder, /<a href="\.\.\/">\[parent directory\]<\/a>/);
    assert.match(folder, /Override &lt;b&gt;desc&lt;\/b&gt;<br>second line/);
    assert.match(folder, /<link rel="canonical" href="https:\/\/mirror\.example\.test\/tools-v1\/">/);
    assert.match(folder, /<link rel="stylesheet" href="\.\.\/styles\.css">/);
    assert.match(folder, /<script src="\.\.\/search\.js"><\/script>/);
    assert.match(folder, /href="https:\/\/example\.org\/src\?a=1&amp;b=2" rel="noopener noreferrer" title="https:\/\/example\.org\/src\?a=1&amp;b=2">example\.org<\/a>/);
    assert.match(folder, /download="b\.zip" rel="noopener noreferrer">b\.zip<\/a>/);
    assert.match(folder, /GPL-3\.0/);
    assert.match(folder, /data-copy="a{64}"/);

    const folderBody = folder.split('<tbody id="listing-body">')[1].split('</tbody>')[0];
    const bRow = folderBody.split('<tr').find(row => row.includes('data-name="b.zip"'));
    assert.match(bRow, /GPL-3\.0/);
    assert.match(bRow, /example\.org/);
    const aRow = folderBody.split('<tr').find(row => row.includes('data-name="a.txt"'));
    assert.match(aRow, /Apache-2\.0/);
    assert.match(aRow, /example\.org/);
    const evilRow = folderBody.split('<tr').find(row => row.includes('data-name="&lt;evil&gt;.bin"'));
    assert.ok(evilRow, 'escaped evil row should exist');
    assert.match(evilRow, /Apache-2\.0/);
    assert.match(evilRow, /https:\/\/github\.com\/OmHackz\/mirror\/releases\/download\/tools%2Fv1\/%3Cevil%3E\.bin/);
    assert.ok(!evilRow.includes('class="hash"'));
    assert.match(evilRow, /<td>10 B<\/td><td>-<\/td><td>0<\/td><td>-<\/td>/);

    const emptyFolder = read(path.join(out, 'empty-folder', 'index.html'));
    assert.match(emptyFolder, /This release has no file assets\./);
    assert.match(emptyFolder, /0 files · 0 B · 0 downloads/);

    const search = read(path.join(out, 'search.js'));
    assert.ok(!search.includes('<script>alert(1)</script>'));
    assert.ok(!search.includes('</script>'));
    assert.match(search, /needletoken/);
    assert.match(search, /\\u003cb\\u003edesc/);
    assert.ok(!search.includes('hidden-draft'));

    for (const file of ['index.html', 'tools-v1/index.html', 'search.js', '404.html']) {
      const content = read(path.join(out, file));
      assert.ok(!content.includes('<script>alert(1)</script>'), `${file} contains unescaped release notes`);
      assert.ok(!content.includes('javascript:'), `${file} contains javascript: URL`);
    }

    const notFound = read(path.join(out, '404.html'));
    assert.match(notFound, /href="\/styles\.css"/);
    assert.ok(!notFound.includes('<script'));

    assert.equal(read(path.join(out, 'CNAME')), 'mirror.example.test\n');
    assert.equal(read(path.join(out, '.nojekyll')), '');
    assert.equal(read(path.join(out, 'robots.txt')), 'User-agent: *\nAllow: /\nSitemap: https://mirror.example.test/sitemap.xml\n');
    assert.match(read(path.join(out, 'sitemap.xml')), /https:\/\/mirror\.example\.test\/tools-v1\//);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('writeSite handles no domain and empty releases', () => {
  const out = makeTempDir();
  try {
    const config = build.validateConfig({
      name: 'Empty Mirror', location: 'Karimpur, India', mainSite: '', domain: '', repo: 'o/r',
      folders: {},
    });
    const model = build.buildModel(config, [], 'o/r');
    build.writeSite(config, model, out, '2026-01-01T00:00:00.000Z');
    const index = read(path.join(out, 'index.html'));
    assert.match(index, /Index of \//);
    assert.match(index, /No releases published yet\./);
    assert.match(index, /0 files · 0 B · 0 downloads/);
    assert.ok(!index.includes('rel="canonical"'));
    assert.ok(!fs.existsSync(path.join(out, 'CNAME')));
    assert.equal(read(path.join(out, 'robots.txt')), 'User-agent: *\nAllow: /\n');
    assert.ok(!fs.existsSync(path.join(out, 'sitemap.xml')));
    assert.equal(read(path.join(out, 'search.js')), 'window.MIRROR_INDEX = [];\n');
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('writeSite refuses unsafe output directories without deleting anything', () => {
  const config = build.validateConfig({ name: 'T', location: 'L', mainSite: '', domain: '', repo: 'o/r' });
  const model = build.buildModel(config, [], 'o/r');
  for (const target of [ROOT, path.dirname(ROOT), path.join(ROOT, '.git'), path.join(ROOT, '.github')]) {
    assert.throws(() => build.writeSite(config, model, target, new Date().toISOString()), /unsafe directory/);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'build.js')));
  assert.ok(fs.existsSync(path.join(ROOT, '.github', 'workflows', 'deploy.yml')));
});

// ---------- CLI integration ----------

test('CLI builds a full site from a local release fixture', () => {
  const dir = makeTempDir();
  const out = path.join(dir, 'site');
  try {
    const fixture = path.join(dir, 'releases.json');
    fs.writeFileSync(fixture, JSON.stringify({
      releases: [
        {
          tag_name: 'tools',
          draft: false,
          body: 'Tools <script>alert(1)</script>\nLine two & more',
          published_at: '2026-01-05T10:00:00Z',
          updated_at: '2026-01-06T12:00:00Z',
          assets: [
            {
              name: '<bad>.zip',
              size: 2048,
              download_count: 7,
              updated_at: '2026-01-06T15:30:00Z',
              digest: `sha256:${HEX_A}`,
              browser_download_url: 'https://github.com/OmHackz/mirror/releases/download/tools/%3Cbad%3E.zip',
            },
            {
              name: 'no-digest.zip',
              size: 1048576,
              download_count: 2,
              updated_at: '2026-01-04T09:00:00Z',
              browser_download_url: 'https://github.com/OmHackz/mirror/releases/download/tools/no-digest.zip',
            },
            {
              name: 'bad-url.bin',
              size: 10,
              download_count: 0,
              browser_download_url: 'javascript:alert(1)',
            },
          ],
        },
        { tag_name: 'empty-folder', body: '', published_at: '2026-02-01T00:00:00Z', assets: [] },
        { tag_name: 'draft-folder', draft: true, assets: [{ name: 'draft.zip', size: 5 }] },
      ],
    }), 'utf8');

    const result = runCli(['--input', fixture, '--out', out]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Loaded 3 release\(s\) from/);
    assert.match(result.stdout, /Generated 2 folders, 3 files \(1\.0 MB\) in/);
    assert.match(result.stderr, /Warning: Skipped 1 draft release/);

    const files = [
      'index.html', 'tools/index.html', 'empty-folder/index.html', '404.html', 'search.js',
      'sitemap.xml', 'robots.txt', '.nojekyll', 'CNAME', 'styles.css', 'mirror.js', 'favicon.svg',
    ];
    for (const file of files) assert.ok(fs.existsSync(path.join(out, file)), `missing ${file}`);
    assert.ok(!fs.existsSync(path.join(out, 'draft-folder')));
    assert.equal(read(path.join(out, 'CNAME')), 'mirror.omhackz.top\n');
    assert.equal(read(path.join(out, 'favicon.svg')), read(path.join(ROOT, 'favicon.svg')));
    assert.equal(read(path.join(out, 'styles.css')), read(path.join(ROOT, 'styles.css')));
    assert.equal(read(path.join(out, 'mirror.js')), read(path.join(ROOT, 'mirror.js')));

    const home = read(path.join(out, 'index.html'));
    assert.match(home, /<title>OmHackz Mirror<\/title>/);
    assert.match(home, /Index of \//);
    assert.ok(!home.includes('Maintained from'));
    assert.ok(!home.includes('https://omhackz.top'));
    assert.match(home, /3 files · 1\.0 MB · 9 downloads · Last rebuild:/);
    assert.match(home, /<link rel="canonical" href="https:\/\/mirror\.omhackz\.top\/">/);
    assert.match(home, /<meta name="theme-color" content="#121212">/);
    assert.match(home, /<meta name="description" content="OmHackz Mirror — 3 files hosted on GitHub Releases">/);
    assert.match(home, /<a href="empty-folder\/"[^>]*>empty-folder\/<\/a>/);
    assert.match(home, /<a href="tools\/"[^>]*>tools\/<\/a>/);
    assert.ok(home.indexOf('empty-folder/') < home.indexOf('tools/'));
    assert.ok(!home.includes('draft-folder'));
    assert.ok(!home.includes(' download="'), 'folders should not have download attributes');

    const tools = read(path.join(out, 'tools', 'index.html'));
    assert.match(tools, /Index of \/tools\//);
    assert.match(tools, /\[parent directory\]/);
    assert.match(tools, /3 files · 1\.0 MB · 9 downloads · Updated /);
    assert.match(tools, /Tools &lt;script&gt;alert\(1\)&lt;\/script&gt;<br>Line two &amp; more/);
    assert.match(tools, /datetime="2026-01-06T15:30:00\.000Z"/);
    assert.match(tools, /datetime="2026-01-04T09:00:00\.000Z"/);
    assert.ok(tools.includes('href="https://github.com/OmHackz/mirror/releases/download/tools/%3Cbad%3E.zip" download="&lt;bad&gt;.zip" rel="noopener noreferrer"'));
    assert.ok(tools.includes('href="https://github.com/OmHackz/mirror/releases/download/tools/no-digest.zip" download="no-digest.zip" rel="noopener noreferrer"'));
    assert.equal((tools.match(/ download="/g) || []).length, 3);
    assert.equal((tools.match(/class="hash"/g) || []).length, 1);
    assert.match(tools, /data-copy="a{64}"[^>]*>a{12}<\/span>/);
    assert.match(tools, /href="https:\/\/github\.com\/OmHackz\/mirror\/releases\/download\/tools\/bad-url\.bin"/);
    assert.ok(!tools.includes('javascript:'));
    assert.ok(!tools.includes('<bad>'));
    assert.ok(!tools.includes('<script>alert(1)</script>'));
    assert.match(tools, /File names download directly\./);
    assert.match(tools, /<form class="meta js-only search-line" id="mirror-search-form"/);

    const empty = read(path.join(out, 'empty-folder', 'index.html'));
    assert.match(empty, /This release has no file assets\./);
    assert.match(empty, /0 files · 0 B · 0 downloads/);
    assert.match(empty, /Updated /);

    const search = read(path.join(out, 'search.js'));
    assert.ok(search.startsWith('window.MIRROR_INDEX = ['));
    assert.ok(!search.includes('</script>'));
    assert.ok(!search.includes('<bad>'));
    assert.ok(!search.includes('draft-folder'));
    assert.match(search, /\\u003cscript\\u003ealert\(1\)\\u003c\/script\\u003e/);

    const sitemap = read(path.join(out, 'sitemap.xml'));
    assert.match(sitemap, /<loc>https:\/\/mirror\.omhackz\.top\/<\/loc>/);
    assert.match(sitemap, /<loc>https:\/\/mirror\.omhackz\.top\/tools\/<\/loc>/);
    assert.match(sitemap, /<loc>https:\/\/mirror\.omhackz\.top\/empty-folder\/<\/loc>/);
    assert.match(read(path.join(out, 'robots.txt')), /Sitemap: https:\/\/mirror\.omhackz\.top\/sitemap\.xml/);
    const nf = read(path.join(out, '404.html'));
    assert.match(nf, /404 — Not found/);
    assert.ok(!nf.includes('<script'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI builds an empty site when there are no releases', () => {
  const dir = makeTempDir();
  const out = path.join(dir, 'site');
  try {
    const fixture = path.join(dir, 'empty.json');
    fs.writeFileSync(fixture, '[]', 'utf8');
    const result = runCli(['--input', fixture, '--out', out]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Loaded 0 release\(s\)/);
    assert.match(result.stdout, /Generated 0 folders, 0 files \(0 B\)/);
    const home = read(path.join(out, 'index.html'));
    assert.match(home, /No releases published yet\./);
    assert.match(home, /0 files · 0 B · 0 downloads/);
    assert.match(home, /<link rel="canonical" href="https:\/\/mirror\.omhackz\.top\/">/);
    assert.equal(read(path.join(out, 'CNAME')), 'mirror.omhackz.top\n');
    assert.match(read(path.join(out, 'robots.txt')), /Sitemap: https:\/\/mirror\.omhackz\.top\/sitemap\.xml/);
    assert.match(read(path.join(out, 'sitemap.xml')), /<loc>https:\/\/mirror\.omhackz\.top\/<\/loc>/);
    assert.equal(read(path.join(out, 'search.js')), 'window.MIRROR_INDEX = [];\n');
    assert.ok(fs.existsSync(path.join(out, '404.html')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI reports argument and input errors with a non-zero exit code', () => {
  const help = runCli(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /OmHackz Mirror builder/);
  assert.match(help.stdout, /--input file\.json/);

  const badArg = runCli(['--bogus']);
  assert.equal(badArg.status, 1);
  assert.match(badArg.stderr, /Build failed: Unknown argument: --bogus/);

  const missing = runCli(['--input', path.join(os.tmpdir(), 'omhackz-does-not-exist-12345.json'), '--out', path.join(os.tmpdir(), 'omhackz-unused-out')]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Build failed:/);
});

test('CLI loads releases from the GitHub API mock server via --api', async () => {
  const http = require('node:http');
  const dir = makeTempDir();
  const out = path.join(dir, 'site');
  let requestUrl = '';
  let authHeader = '';
  const server = http.createServer((req, res) => {
    requestUrl = req.url;
    authHeader = req.headers.authorization || '';
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify([
      {
        tag_name: 'api-folder',
        draft: false,
        published_at: '2026-07-01T00:00:00Z',
        assets: [
          {
            name: 'file.bin',
            size: 512,
            download_count: 3,
            updated_at: '2026-07-01T01:00:00Z',
            digest: `sha256:${HEX_B}`,
            browser_download_url: `https://github.com/OmHackz/mirror/releases/download/api-folder/file.bin`,
          },
        ],
      },
    ]));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    const result = await new Promise(resolve => {
      const { spawn } = require('node:child_process');
      const child = spawn(process.execPath, [BUILD_SCRIPT, '--api', `http://127.0.0.1:${port}`, '--out', out], {
        cwd: ROOT,
        env: Object.assign({}, process.env, { GITHUB_TOKEN: 'test-token', GH_TOKEN: '', MIRROR_REPO: '', MIRROR_OUT: '' }),
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', chunk => { stdout += chunk; });
      child.stderr.on('data', chunk => { stderr += chunk; });
      child.on('close', status => resolve({ status, stdout, stderr }));
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(requestUrl, '/repos/OmHackz/mirror/releases?per_page=100');
    assert.equal(authHeader, 'Bearer test-token');
    assert.match(result.stdout, /Fetched 1 release\(s\) from OmHackz\/mirror/);
    assert.match(result.stdout, /Generated 1 folder, 1 file \(512 B\)/);
    const folder = read(path.join(out, 'api-folder', 'index.html'));
    assert.match(folder, /file\.bin/);
    assert.match(folder, /download="file\.bin"/);
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
