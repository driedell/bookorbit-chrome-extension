# Send to BookOrbit

Chrome MV3 extension that sends an [Archive of Our Own](https://archiveofourown.org) work to your BookOrbit library as an EPUB (chapter markers / TOC included).

FanFiction.net and Wattpad are **not** in this MVP build.

## Features (AO3 MVP)

- Options: BookOrbit base URL (default `http://localhost:3000`) + pasted API key
- Validates the key with `GET /api/v1/auth/me`
- Scrapes AO3 work metadata and chapter HTML
- Builds an EPUB locally (EPUB3 nav + NCX TOC)
- Uploads via library multipart or chunked upload
- PATCHes metadata, including source URL into a custom **Link** field named **Link**
- Popup success shows `bookId` only (no new tab)

## Prerequisites

1. A running BookOrbit instance you can reach from Chrome (e.g. `http://localhost:3000`).
2. A **write** API key with:
   - `library_upload`
   - `library_edit_metadata`
3. On the target library, a custom metadata field:
   - Type: **Link** (`url`)
   - Display name: **Link**
   - Enabled for that library

Optional custom **text** fields (same library): `Fandoms`, `Warnings`, `Rating`. If missing, those values are skipped (not written as prefixed tags).

## Develop / build

```bash
npm install
npm run build
```

Load-unpacked path: `dist/` after build.

Dev watch:

```bash
npm run dev
```

Then load the unpacked path Vite prints (usually `dist/`).

```bash
npm test        # unit smoke (EPUB + metadata mapping)
npm run typecheck
```

## Load unpacked in Chrome

1. `npm run build`
2. Chrome → `chrome://extensions` → enable **Developer mode**
3. **Load unpacked** → select this repo’s `dist` folder
4. Open the extension **Options**
5. Set base URL (default `http://localhost:3000`) and paste your `bok_…` key
6. Click **Test connection** (grant host permission when prompted)
7. Open an AO3 work (`https://archiveofourown.org/works/…`)
8. Click the extension icon → pick library/folder → **Send to BookOrbit**
9. Success shows `bookId: <n>` — open that book in BookOrbit yourself

## Test against localhost:3000

1. Start BookOrbit locally so the API is on `http://localhost:3000`.
2. In BookOrbit UI, create an API key with `library_upload` + `library_edit_metadata`.
3. Ensure a library allows `epub`, and create/enable the **Link** custom field.
4. Load the unpacked extension, save Options, Test connection.
5. Send a short public AO3 work and confirm the book appears with title/authors/summary/tags and Link URL.

Without BookOrbit running, you can still:

- Build the extension (`npm run build`)
- Run unit tests (`npm test`)
- Open Options / popup UI (connection and send will fail until the API is up)

## Permissions

- `storage` — settings + last library/folder
- `activeTab` / `scripting` / `tabs` — talk to the AO3 tab
- Host: `https://archiveofourown.org/*`
- Optional hosts: your BookOrbit origin (requested when saving/testing Options)

## Out of scope (this repo revision)

- FanFiction.net / Wattpad scrapers
- Fanfic update scanning / re-download
- Changes to the BookOrbit server app
