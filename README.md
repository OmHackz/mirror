# OmHackz Mirror

A static, classic-looking directory listing for files hosted as GitHub Release assets in this `mirror` repository. Served by GitHub Pages at **https://mirror.omhackz.top/**.

No server, database, framework, or paid services. One zero-dependency Node script (`build.js`) reads the GitHub Releases API and generates plain HTML pages into `site/` (ignored by Git). A test suite (`test.js`) covers the helpers, API pagination/retries, HTML escaping, and full CLI builds.

## How it works

- **One release = one folder.** The release tag is the folder name (sanitized to a safe flat folder name; collisions get `-2`, `-3`, ...), and each release asset is a file in that folder.
- Draft releases are skipped; published releases (including prereleases) are listed. Deleted releases disappear on the next build.
- File names link straight to the GitHub release asset URL with a `download` attribute and a `releases/download/<tag>/<file>` fallback, so files download directly instead of opening in the browser. GitHub serves asset URLs with `Content-Disposition: attachment`.
- SHA-256 comes from each asset's `digest` field (first 12 characters shown, click to copy the full hash; `-` if GitHub has no digest yet).
- Release notes become the folder's description; `mirror.json` can override descriptions, sources, and licenses per folder or file.
- The builder retries transient GitHub API failures (network errors, 429, 5xx, 403 rate-limit responses with `Retry-After`), fails clearly on rate limits, follows `Link` pagination, and guards against pagination loops.
- Generated output in `site/`: `index.html`, `<slug>/index.html`, `404.html`, `search.js`, `styles.css`, `mirror.js`, `favicon.svg`, `.nojekyll`, `CNAME`, `sitemap.xml`, and `robots.txt`.
- All names, descriptions, URLs, and search-index entries are HTML/script-escaped. Invalid output directories (repo root, ancestors, `.git`, `.github`) are refused before anything is deleted.
- The listing works without JavaScript; global search, column sorting (folders always first, sort preference kept per session), and click-to-copy hashes are progressive add-ons. Press `/` to focus search.

## Setup on GitHub

### 1. Enable GitHub Pages with GitHub Actions as the source

1. Go to the repository **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. The workflow in `.github/workflows/deploy.yml` runs tests, rebuilds, and deploys automatically on:
   - a release being **published**, **edited**, **deleted**, **prereleased**, or promoted to a full release,
   - a push that changes `mirror.json`, the builder/client code, tests, or the workflow itself,
   - a daily schedule (03:00 UTC),
   - the **Run workflow** button under **Actions → Build and deploy mirror**.
4. To trigger the first deploy manually, open **Actions → Build and deploy mirror → Run workflow**. Each run must pass `node --test test.js` before building.

The workflow uses the built-in `GITHUB_TOKEN` (read-only access to releases, plus Pages write permissions declared in the workflow).

### 2. Set the custom domain in the repository settings

1. In **Settings → Pages → Custom domain**, enter `mirror.omhackz.top` and click **Save**.
2. `CNAME` is checked into this repo and also generated inside `site/` so it survives every Actions deploy. (Keep `domain` in `mirror.json` in sync if you ever change it.)

### 3. Add the DNS record

At your DNS provider for `omhackz.top`, add:

| Type | Name | Value |
| --- | --- | --- |
| `CNAME` | `mirror` | `omhackz.github.io` |

Wait for DNS propagation, then click **Check DNS** in **Settings → Pages** if it appears.

### 4. Turn on HTTPS

In **Settings → Pages**, tick **Enforce HTTPS**. GitHub issues and renews a Let's Encrypt certificate automatically once the custom domain is verified.

## Adding files

### Upload a file

1. Open **Releases → Draft a new release** (or edit an existing release).
2. Set the **Tag** to the folder name you want, e.g. `tools` or `fonts-2026`. Pick **Create a new tag** or use an existing one.
3. Leave **Set as a pre-release** and **Set as the latest release** however you like; only **Draft** releases are hidden from the mirror.
4. Attach files under **Attach binaries by dropping them here** (up to **2 GiB per file**) and optionally write **Release notes** — they appear as the folder's description.
5. Click **Publish release** (or **Update release**). The workflow rebuilds and deploys the site automatically; GitHub computes each asset's SHA-256 `digest` too.
6. Tags containing `/` or unsafe characters are converted to safe folder names automatically.

### Edit `mirror.json`

`mirror.json` holds the site name, custom domain, and optional per-folder / per-file metadata. The `location` and `mainSite` fields are still accepted for compatibility but are not displayed on the generated pages (no location/main-site line is rendered):

```json
{
  "name": "OmHackz Mirror",
  "location": "Karimpur, India",
  "mainSite": "https://omhackz.top",
  "domain": "mirror.omhackz.top",
  "repo": "OmHackz/mirror",
  "description": "Optional site-wide description shown on the home page",
  "defaultLicense": "",
  "folders": {
    "tools": {
      "description": "Optional override for the folder description (defaults to release notes)",
      "source": "https://github.com/OmHackz/tools",
      "license": "MIT",
      "files": {
        "tool.zip": {
          "description": "Optional note, included in search",
          "source": "https://example.org/upstream",
          "license": "GPL-3.0"
        }
      }
    }
  }
}
```

- `source` and `license` inherit: file → folder → `defaultLicense` (for license). Source can be a URL (shown as a linked hostname) or plain text.
- Missing source, license, or SHA-256 displays `-`.
- Folder keys in `mirror.json` can match either the exact release tag or its sanitized folder slug. Entries that match no published release/asset produce a warning in the build log instead of failing the build.
- Commit and push `mirror.json`; the push itself triggers a redeploy (the daily schedule and **Run workflow** button also rebuild).
- All names, descriptions, and URLs are HTML-escaped when rendering.

### Split files over 2 GiB

GitHub limits each Release asset to **2 GiB**. Split large files into parts under 2 GiB (for example 1900 MiB), upload every part as an asset in the same release, and note the reassembly command in the release notes or `mirror.json`.

Windows (7-Zip or built-in):

```bat
rem Split into 1900 MiB chunks
7z a -v1900m bigfile.7z bigfile.iso

rem Reassemble (7-Zip joins the parts automatically, or use copy /b)
copy /b bigfile.iso.001 + bigfile.iso.002 + bigfile.iso.003 bigfile.iso
```

Linux / macOS:

```sh
split -b 1900m bigfile.iso bigfile.iso.part-
cat bigfile.iso.part-* > bigfile.iso
sha256sum bigfile.iso
```

Upload an accompanying `.sha256` file if you want people to verify the reassembled file.

## Build locally

Requires Node 18+ (no `npm install` needed):

```sh
node --test test.js                   # run the test suite
node build.js                         # reads the repo's GitHub Releases API
GITHUB_TOKEN=ghp_xxx node build.js    # higher API rate limit
node build.js --repo OmHackz/mirror --out site
node build.js --input releases.json   # offline test with a saved API response
node build.js --help
```

Open `site/index.html` directly in a browser. `--input` accepts either an array of release objects or `{ "releases": [...] }`. `--api` points the fetcher at a different GitHub API base URL (for example a local mock server).
