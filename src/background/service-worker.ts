import { ensureHostPermission, loadSettings } from "../lib/bookorbit/settings";

const EXTENSION_VERSION = chrome.runtime.getManifest().version;

type ThinMessage =
  | { type: "FANFIC_PING" }
  | { type: "FANFIC_CHECK_NOW"; bookId?: number }
  | { type: "FANFIC_DRAIN_PENDING_PULLS"; bookId?: number }
  | { type: "FANFIC_PULL_UPDATE"; bookId: number; linkUrl?: string; libraryId?: number }
  | { type: "FANFIC_GET_POLL_STATUS" }
  | { type: "FANFIC_GET_PULL_PROGRESS"; bookId?: number }
  | { type: "FANFIC_SET_POLL_INTERVAL"; pollInterval?: string };

function isFanficMessage(message: unknown): message is ThinMessage {
  if (!message || typeof message !== "object" || !("type" in message)) return false;
  const t = (message as { type: string }).type;
  return (
    t === "FANFIC_PING" ||
    t === "FANFIC_CHECK_NOW" ||
    t === "FANFIC_DRAIN_PENDING_PULLS" ||
    t === "FANFIC_PULL_UPDATE" ||
    t === "FANFIC_GET_POLL_STATUS" ||
    t === "FANFIC_GET_PULL_PROGRESS" ||
    t === "FANFIC_SET_POLL_INTERVAL"
  );
}

/**
 * Phase 3 thin extension: Nest owns detect + Pull.
 * Keep message types for older BookOrbit clients, but return Nest-owns responses (no Chrome scrape/alarms).
 */
async function handleFanficMessage(message: ThinMessage): Promise<Record<string, unknown>> {
  switch (message.type) {
    case "FANFIC_PING":
      return { ok: true, version: EXTENSION_VERSION, nestOwnsDetect: true, nestOwnsPull: true };
    case "FANFIC_GET_POLL_STATUS":
      return {
        ok: true,
        nestOwnsDetect: true,
        status: {
          detail: "BookOrbit Nest owns daily/weekly detect. Use Check for updates in the library UI.",
        },
      };
    case "FANFIC_GET_PULL_PROGRESS":
      return { ok: true, nestOwnsPull: true, progress: null };
    case "FANFIC_SET_POLL_INTERVAL":
      return {
        ok: true,
        nestOwnsDetect: true,
        detail: "Schedule is configured on the BookOrbit server (Nest detect). Extension alarms are disabled.",
      };
    case "FANFIC_CHECK_NOW":
      return {
        ok: false,
        nestOwnsDetect: true,
        error: "Nest owns detect. Use Check for updates in BookOrbit (library header or book Details).",
      };
    case "FANFIC_DRAIN_PENDING_PULLS":
    case "FANFIC_PULL_UPDATE":
      return {
        ok: false,
        nestOwnsPull: true,
        error: "Nest owns Pull. Use Pull update in BookOrbit Details; the extension no longer scrapes or drains Pull.",
      };
    default:
      return { ok: false, error: "Unknown fanfic message" };
  }
}

chrome.runtime.onInstalled.addListener(() => {
  console.info("[Send to BookOrbit] installed", EXTENSION_VERSION, "(thin: Nest owns detect/Pull)");
  // Clear legacy poll / pending-pull alarms from older builds.
  void chrome.alarms.clearAll().catch(() => undefined);
});

chrome.runtime.onStartup.addListener(() => {
  void chrome.alarms.clearAll().catch(() => undefined);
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

  if (isFanficMessage(message)) {
    void (async () => {
      try {
        sendResponse(await handleFanficMessage(message));
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();
    return true;
  }

  return false;
});

/** BookOrbit web app → extension (externally_connectable origins). */
chrome.runtime.onMessageExternal.addListener((message, _sender, sendResponse) => {
  if (!isFanficMessage(message)) {
    sendResponse({ ok: false, error: "Unsupported external message" });
    return false;
  }
  void (async () => {
    try {
      sendResponse(await handleFanficMessage(message));
    } catch (err) {
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  })();
  return true;
});

void chrome.alarms.clearAll().catch(() => undefined);
