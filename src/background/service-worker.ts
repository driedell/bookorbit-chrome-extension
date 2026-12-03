import { ensureHostPermission, loadSettings } from "../lib/bookorbit/settings";

chrome.runtime.onInstalled.addListener(() => {
  console.info("[Send to BookOrbit] installed");
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "ENSURE_HOST_PERMISSION") {
    void (async () => {
      try {
        const settings = await loadSettings();
        await ensureHostPermission(settings.baseUrl);
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();
    return true;
  }
  return false;
});
