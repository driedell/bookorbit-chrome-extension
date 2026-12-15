# Send to BookOrbit

Chrome MV3 extension that sends fanfic works from **AO3**, **FanFiction.net**, **Wattpad**, and **Royal Road** to your BookOrbit library, and runs **Scan FanFics** light-meta in the browser.

## Working tip

Long-lived branch: **`main`** (formerly `feat/fanfic-thin-extension`). This is the Nest-assist thin extension: browser light-meta Scan + EPUB Send/Pull. Pair with BookOrbit fork tip `feat/fanfic-manager` on [driedell/bookorbit](https://github.com/driedell/bookorbit).

## Hybrid ownership (0.9.x)

| Concern                                              | Owner                                                                     |
| ---------------------------------------------------- | ------------------------------------------------------------------------- |
| **Scan FanFics** / light-meta detect (chapter count) | **This extension** (browser cookies)                                      |
| 1-click **Send** (all sites)                         | **Extension** gathers EPUB → BookOrbit upload APIs                        |
| Send AO3 / Wattpad / Royal Road                      | Extension scrape + local `jszip` EPUB                                     |
| Send FFN                                             | Extension → **FicHub** EPUB download; browser scrape+EPUB if FicHub fails |
| Watches / baselines / Pull queue UX                  | **Nest**                                                                  |
| **Pull** / auto-pull EPUB                            | **Extension** (browser scrape/FicHub + upload); Nest enqueues only        |
| Import from Link (Upload modal)                      | Nest optional server path (not used by extension Send)                    |

Library **Scan FanFics** wakes the extension with `FANFIC_SCAN` (`libraryId` optional). The extension claims detect work when Nest ships `POST /fanfic-detect/claim`, otherwise loads `GET /fanfic-watches?enabled=true&libraryId=…`, runs offscreen light-meta, and `POST`s `report-update`.

## Features

- Dark UI (popup + Options) matching BookOrbit’s teal accent
- Options: base URL (localhost **or** tunnel/VPS), API key, default library, Watch/auto-pull Send defaults
- Send builds/gathers EPUB in the extension for AO3, FFN, Wattpad, and Royal Road (no Nest Import on Send)
- Pref note: Nest AO3 Import 429 on large works → use extension browser EPUB Send
- Scan re-claims Nest detect batches (limit 50) until empty so leftovers do not wait for the alarm
- Validates the key with `GET /api/v1/auth/me`

## Prerequisites

1. A BookOrbit Nest you can reach from Chrome — localhost **or** a public tunnel/VPS URL.
2. A **write** API key with Upload books + Edit metadata (+ Delete books to overwrite by Link).
3. Prefer scoping the key to your fanfic library.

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
5. Set base URL (`http://127.0.0.1:3001` or `https://your-tunnel…`) and paste your `bok_…` key
6. Click **Test connection**, choose default library
7. Open a supported work page → **Send**, or use BookOrbit library **Scan FanFics**

## Remote base URL

- Options **BookOrbit base URL** may be `http://127.0.0.1:3001` / localhost, **or** a Cloudflare tunnel / VPS public URL.
- Auth remains the pasted API key.
- Browser and Nest **need not be co-located**. Same-machine is only required when the configured base URL is localhost.

## Permissions

- `storage` — settings + last library/folder
- `activeTab` / `tabs` / `scripting` — talk to fanfic tabs (Royal Road chapter fallback)
- `alarms` — Daily/Weekly Nest claim-backup detect wakes + 1-minute pending-Pull drain
- `offscreen` — light-meta HTML/JSON parse + quiet AO3 Pull scrape without a visible tab
- Hosts: AO3, FanFiction.net (www + m), Wattpad, **Royal Road**, **fichub.net** (FFN EPUB)
- Optional hosts: your BookOrbit origin (requested when saving/testing Options)
- `externally_connectable`: localhost BookOrbit (`:3000`/`:3001`/`:3002`) for `FANFIC_SCAN` + `FANFIC_PULL_WAKE`

## Out of scope (hybrid product path)

- Nest-first happy-path Scan (extension owns light-meta)
- Nest Import as extension Send path (Upload modal may still use Nest Import later)
- Nest Pull EPUB scrape for happy path (extension owns browser EPUB Pull; Nest only enqueues)
- Nest Royal Road site adapters (extension-only for RR EPUB)
- Chrome Web Store packaging
