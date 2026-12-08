# Send to BookOrbit

Chrome MV3 extension that sends fanfic works from **AO3**, **FanFiction.net**, and **Wattpad** to your BookOrbit library, and runs **Scan FanFics** light-meta in the browser.

## Hybrid ownership (0.8.x)

| Concern | Owner |
| --- | --- |
| **Scan FanFics** / light-meta detect (chapter count) | **This extension** (browser cookies) |
| 1-click **Send** (URL → Nest Import) | Extension → Nest import APIs |
| **Pull** / auto-pull / EPUB assembly | **Nest** (`nestOwnsPull`) |
| Import from Link + Watch checkbox | Nest (Upload modal) |

Library **Scan FanFics** wakes the extension with `FANFIC_SCAN` (`libraryId` optional). The extension claims detect work when Nest ships `POST /fanfic-detect/claim`, otherwise loads `GET /fanfic-watches?enabled=true&libraryId=…`, runs offscreen light-meta, and `POST`s `report-update` (optional `complete` / `progress`).

## Features

- Dark UI (popup + Options) matching BookOrbit’s teal accent
- Options: base URL (localhost **or** tunnel/VPS), API key, default library, Watch/auto-pull Send defaults
- Nest Import Send; FFN Cloudflare browser-assist on Send when Nest needs chapter HTML
- Legacy `FANFIC_ASSIST_LIGHT_META` still accepted (Nest-first AO3 assist); hybrid Scan prefers `FANFIC_SCAN`
- Validates the key with `GET /api/v1/auth/me`

## Prerequisites

1. A BookOrbit Nest you can reach from Chrome — localhost **or** a public tunnel/VPS URL.
2. A **write** API key with Upload books + Edit metadata (Manage libraries recommended).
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

- Options **BookOrbit base URL** may be `http://127.0.0.1:3001` / localhost, **or** a Cloudflare tunnel / VPS public HTTPS URL.
- Auth remains the pasted API key.
- Browser and Nest **need not be co-located**. Same-machine is only required when the configured base URL is localhost.

## Permissions

- `storage` — settings + last library/folder
- `activeTab` / `tabs` — talk to the active fanfic tab
- `alarms` — Daily/Weekly Nest claim-backup detect wakes (not Pull drain)
- `offscreen` — light-meta HTML/JSON parse without a visible tab
- Hosts: AO3, FanFiction.net (www + m), Wattpad
- Optional hosts: your BookOrbit origin (requested when saving/testing Options)
- `externally_connectable`: localhost BookOrbit (`:3000`/`:3001`/`:3002`) for `FANFIC_SCAN` (+ legacy assist/Pull wake types)

## Out of scope (hybrid product path)

- Local MV3 EPUB builder / pending-Pull drain as product Pull SoT (emergency full tip only)
- Nest-first happy-path Scan (extension owns light-meta)
- Chrome Web Store packaging
