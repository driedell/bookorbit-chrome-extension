import { defineManifest } from "@crxjs/vite-plugin";

export default defineManifest({
  manifest_version: 3,
  name: "Send to BookOrbit",
  description:
    "1-click Send AO3 / FFN / Wattpad / Royal Road to BookOrbit (browser EPUB gather + upload). Extension Scan light-meta + Pull drain; Nest owns watches/Pull enqueue.",
  version: "0.9.13",
  icons: {
    "16": "icons/icon-16.png",
    "32": "icons/icon-32.png",
    "48": "icons/icon-48.png",
    "128": "icons/icon-128.png",
  },
  action: {
    default_popup: "src/popup/index.html",
    default_title: "Send to BookOrbit",
    default_icon: {
      "16": "icons/icon-16.png",
      "32": "icons/icon-32.png",
      "48": "icons/icon-48.png",
      "128": "icons/icon-128.png",
    },
  },
  options_ui: {
    page: "src/options/index.html",
    open_in_tab: true,
  },
  background: {
    service_worker: "src/background/service-worker.ts",
    type: "module",
  },
  permissions: [
    "storage",
    "activeTab",
    "tabs",
    "alarms",
    "offscreen",
    "scripting",
  ],
  host_permissions: [
    "https://archiveofourown.org/*",
    "https://www.fanfiction.net/*",
    "https://m.fanfiction.net/*",
    "https://www.wattpad.com/*",
    "https://www.royalroad.com/*",
    "https://fichub.net/*",
    // Chapter/author-note images are often on Discord/imgur/etc.; Pull embeds them quietly.
    "https://*/*",
  ],
  optional_host_permissions: ["http://*/*"],
  externally_connectable: {
    // Live BookOrbit + local test UI (3002) / API (3001) / default (3000).
    matches: [
      "http://localhost:3000/*",
      "http://127.0.0.1:3000/*",
      "http://localhost:3001/*",
      "http://127.0.0.1:3001/*",
      "http://localhost:3002/*",
      "http://127.0.0.1:3002/*",
    ],
  },
  content_scripts: [
    {
      matches: [
        "https://archiveofourown.org/works/*",
        "https://archiveofourown.org/series/*",
      ],
      js: ["src/content/ao3/index.ts"],
      run_at: "document_idle",
    },
    {
      matches: [
        "https://www.fanfiction.net/s/*",
        "https://m.fanfiction.net/s/*",
      ],
      js: ["src/content/ffn/index.ts"],
      run_at: "document_idle",
    },
    {
      // Broad host match; scraper errors clearly off story/part pages.
      matches: ["https://www.wattpad.com/*"],
      js: ["src/content/wattpad/index.ts"],
      run_at: "document_idle",
    },
    {
      matches: ["https://www.royalroad.com/fiction/*"],
      js: ["src/content/royalroad/index.ts"],
      run_at: "document_idle",
    },
  ],
});
