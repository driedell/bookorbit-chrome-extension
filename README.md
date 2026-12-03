# Send to BookOrbit

Chrome MV3 extension that sends fanfic works from **AO3**, **FanFiction.net**, and **Wattpad** to your BookOrbit library as an EPUB (chapter markers / TOC included).

## Features

- Options: BookOrbit base URL (default `http://localhost:3000`) + pasted API key
- Validates the key with `GET /api/v1/auth/me`
- Site adapters scrape a shared `WorkSnapshot` (metadata + chapter HTML)
- Builds an EPUB locally (EPUB3 nav + NCX TOC)
- Uploads via library multipart or chunked upload
- PATCHes metadata, including the canonical work/chapter-1 URL into a custom **Link** field named **Link** (normalized even if you open a later chapter)
- If a book in the target library already has that Link URL, **overwrites** it (replace EPUB) instead of duplicating
- Popup success shows `bookId` only (no new tab)
- Wattpad login walls / rate limits soft-fail with clear popup warnings (partial chapter sets when possible)

## Prerequisites

1. A running BookOrbit instance you can reach from Chrome (e.g. `http://localhost:3000`).
2. A **write** API key with:
   - `library_upload`
   - `library_edit_metadata`
   - `library_delete_books` (required to **overwrite** an existing book that already has the same Link URL)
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

```bash
npm run dev       # watch
npm test          # unit smoke
npm run typecheck
```

## Load unpacked in Chrome

1. `npm run build`
2. Chrome → `chrome://extensions` → enable **Developer mode**
3. **Load unpacked** → select this repo’s `dist` folder
4. Open the extension **Options**
5. Set base URL (default `http://localhost:3000`) and paste your `bok_…` key
6. Click **Test connection** (grant host permission when prompted)
7. Open a supported work page (see below)
8. Click the extension icon → pick library/folder → **Send to BookOrbit**
9. Success shows `bookId: <n>` — open that book in BookOrbit yourself

## Supported sites

### Archive of Our Own

- URL: `https://archiveofourown.org/works/{id}` (chapter URLs also work)
- Prefers full-work fetch (`?view_full_work=true`); falls back to per-chapter
- Chapter bodies come from each `div.chapter[id^=chapter-]` article (`div.userstuff[role=article]`), not nested `.chapter.preface` summaries
- Per-chapter AO3 summaries (when present) are placed in the EPUB between the chapter title and the story body, labeled **Summary:** (chapter 1 falls back to the work-level summary when AO3 omits a chapter preface summary)
- Chapter start notes go after the summary; end notes go after the story body, labeled **Notes:**

### FanFiction.net

- URL: `https://www.fanfiction.net/s/{id}/…` or `https://m.fanfiction.net/s/{id}/…`
- Reads `#profile_top` metadata and `#chap_select` chapters; body from `#storytext`
- Smoke: open a public multi-chapter story, confirm title/author/chapter count in the popup, Send, check `bookId`

### Wattpad

- URL: `https://www.wattpad.com/story/{id}` (preferred) or a part page `https://www.wattpad.com/{partId}-…`
- Uses Wattpad JSON APIs when available; DOM fallback otherwise
- **Login walls / mature locks:** log into Wattpad in the same browser profile, then retry. The popup shows scrape warnings; if some parts load, Send builds a partial EPUB and notes how many parts were included
- **Rate limits:** fetch stops early with a clear warning — wait and retry
- Smoke: open a public story while logged in, Send a short work first

## Test against localhost:3000

1. Start BookOrbit locally on `http://localhost:3000`.
2. Create an API key with `library_upload` + `library_edit_metadata`.
3. Ensure a library allows `epub`, and create/enable the **Link** custom field.
4. Load the unpacked extension, save Options, Test connection.
5. Send one short work per site (AO3, FFN, Wattpad) and confirm title/authors/summary/Link URL.

Without BookOrbit running, you can still build (`npm run build`), unit-test (`npm test`), and open Options/popup UI.

## Permissions

- `storage` — settings + last library/folder
- `activeTab` / `tabs` — talk to the active fanfic tab
- Hosts: AO3, FanFiction.net (www + m), Wattpad
- Optional hosts: your BookOrbit origin (requested when saving/testing Options)

## Out of scope

- Fanfic update scanning / re-download
- Changes to the BookOrbit server app
- Chrome Web Store packaging
