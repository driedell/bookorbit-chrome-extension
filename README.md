# Send to BookOrbit

Chrome MV3 extension that sends fanfic works from **AO3**, **FanFiction.net**, and **Wattpad** to your BookOrbit library as an EPUB (chapter markers / TOC included).

## Features

- Dark UI (popup + Options) matching BookOrbit’s teal accent
- Options: base URL, API key guidance, default **library**, Ensure fanfic fields; popup picks **folder** (remembered)
- Fanfic update checks: Daily/Weekly light meta poll + **Check now**; reports update-available to BookOrbit; **Pull update** full-scrapes on demand (AO3 → FFN → Wattpad). AO3 Pull prefers quiet offscreen fetch (background tab fallback); progress POSTs to BookOrbit for the Details “Waiting for extension” bar. Pending Pull queue is drained every ~1 minute while Chrome runs (and on popup open / Check now)
- Validates the key with `GET /api/v1/auth/me`
- Site adapters scrape a shared `WorkSnapshot` (metadata + chapter HTML); AO3 series pages send every work
- Builds an EPUB locally (EPUB3 nav + NCX TOC)
- Uploads via library multipart or chunked upload
- PATCHes metadata, including the canonical work URL into a custom **Link** field
- If a book in the target library already has that Link URL, **overwrites** it instead of duplicating
- Auto-creates/enables fanfic custom fields (Link, Warnings, Rating, Relationships, Characters, Categories, Complete) when the key has `manage_libraries`; fandoms→genres, freeform→tags
- Popup uses Options library default + remembered folder; success shows `bookId` only
- Wattpad login walls / rate limits soft-fail with clear popup warnings

## Prerequisites

1. A running BookOrbit instance you can reach from Chrome (e.g. `http://localhost:3000`).
2. A **write** API key (BookOrbit → Create API key) with:
   - **Upload books** (`library_upload`)
   - **Edit metadata** (`library_edit_metadata`)
   - **Delete books** (`library_delete_books`) — required to overwrite by Link
   - **Manage libraries** (`manage_libraries`) — optional; enables auto-create of fanfic custom fields
3. Prefer scoping the key to your fanfic library (e.g. FanFics).

Custom fields auto-created when Manage libraries is present: **Link** (url); **Warnings**, **Rating**, **Relationships**, **Characters**, **Categories** (text); **Complete** (checkbox). Fandoms → built-in **genres**; freeform/additional → built-in **tags**. Otherwise create the custom fields in BookOrbit.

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
6. Click **Test connection**, choose default library, optionally **Ensure fanfic fields**
7. Open a supported work (or AO3 series) page
8. Click the extension icon → pick folder if needed → **Send to BookOrbit**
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
- `activeTab` / `tabs` — talk to the active fanfic tab; Pull uses a background tab only as fallback (AO3 prefers offscreen)
- `alarms` — Daily/Weekly light update checks + 1-minute pending-Pull drain
- `offscreen` — light meta + quiet AO3 Pull scrape without a visible tab
- Hosts: AO3, FanFiction.net (www + m), Wattpad
- Optional hosts: your BookOrbit origin (requested when saving/testing Options)
- `externally_connectable`: localhost BookOrbit (`:3000`/`:3001`/`:3002`) for immediate Pull wake (`FANFIC_PULL_UPDATE` with `bookId`, or `FANFIC_DRAIN_PENDING_PULLS`), Check now, and pull-progress messages. 1-minute pending-pull drain remains the fallback if the page message fails.

## Out of scope

- BookOrbit watches / inbox / in-place replace server APIs (extension stubs + contract)
- Auto-push EPUB on detect (Pull is manual)
- Changes to the BookOrbit server app (separate repo)
- Chrome Web Store packaging
