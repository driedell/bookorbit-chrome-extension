import { defineManifest } from "@crxjs/vite-plugin";

export default defineManifest({
  manifest_version: 3,
  name: "Send to BookOrbit",
  description: "Send Archive of Our Own works to your BookOrbit library as EPUB.",
  version: "0.1.0",
  action: {
    default_popup: "src/popup/index.html",
    default_title: "Send to BookOrbit",
  },
  options_ui: {
    page: "src/options/index.html",
    open_in_tab: true,
  },
  background: {
    service_worker: "src/background/service-worker.ts",
    type: "module",
  },
  permissions: ["storage", "activeTab", "tabs"],
  host_permissions: ["https://archiveofourown.org/*"],
  optional_host_permissions: ["http://*/*", "https://*/*"],
  content_scripts: [
    {
      matches: ["https://archiveofourown.org/works/*"],
      js: ["src/content/ao3/index.ts"],
      run_at: "document_idle",
    },
  ],
});
