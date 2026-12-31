# OmHackz Mirror

A static, classic-looking directory listing for files hosted as GitHub Release assets in this `mirror` repository. Served by GitHub Pages at **https://mirror.omhackz.top/**.

No server, database, framework, or paid services. One Node script (`build.js`) reads the GitHub Releases API and generates plain HTML pages into `site/` (ignored by Git).

## How it works

- **One release = one folder.** The release tag is the folder name, and each release asset is a file in that folder.
- Draft releases are skipped; published releases (including prereleases) are listed.
- File names link straight to `browser_download_url`; SHA-256 comes from each asset's `digest` field (first 12 characters shown, click to copy the full hash).
- Release notes become the folder's description.
- `CNAME`, `styles.css`, `mirror.js`, `search.js`, `index.html`, and `<tag>/index.html` are generated into `site/` and deployed as the Pages artifact root.
- The listing works without JavaScript; search (across all folders), column sorting, and hash copying are progressive add-ons.

## Setup on GitHub

### 1. Enable GitHub Pages with GitHub Actions as the source

1. Go to the repository **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. The workflow in `.github/workflows/deploy.yml` runs automatically on:
   - a release being **published** or **edited**,
   - a daily schedule (03:00 UTC),
   - the **Run workflow** button under **Actions → Build and deploy mirror**.
4. To trigger the first deploy manually, open **Actions → Build and deploy mirror → Run workflow**.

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

`mirror.json` holds the site name, location (`Karimpur, India`), main site link (`https://omhackz.top`), custom domain, and optional per-folder / per-file metadata:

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
- Commit and push `mirror.json`; the daily schedule or the manual **Run workflow** button will redeploy (or trigger **Run workflow** right away).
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
node build.js                         # reads the repo's GitHub Releases API
GITHUB_TOKEN=ghp_xxx node build.js    # higher API rate limit
node build.js --repo OmHackz/mirror --out site
node build.js --input releases.json   # offline test with a saved API response
```

Open `site/index.html` directly in a browser. `--input` accepts either an array of release objects or `{ "releases": [...] }`.
