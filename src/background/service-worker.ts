import { ensureHostPermission, loadSettings } from "../lib/bookorbit/settings";
import {
  runAssistLightMeta,
  type AssistLightMetaItem,
} from "../lib/update/assist-light-meta";

const EXTENSION_VERSION = chrome.runtime.getManifest().version;

type ThinMessage =
  | { type: "FANFIC_PING" }
  | { type: "FANFIC_CHECK_NOW"; bookId?: number }
  | { type: "FANFIC_DRAIN_PENDING_PULLS"; bookId?: number }
  | {
      type: "FANFIC_PULL_UPDATE";
      bookId: number;
      linkUrl?: string;
      libraryId?: number;
    }
  | { type: "FANFIC_GET_POLL_STATUS" }
  | { type: "FANFIC_GET_PULL_PROGRESS"; bookId?: number }
  | { type: "FANFIC_SET_POLL_INTERVAL"; pollInterval?: string }
  | {
      type: "FANFIC_ASSIST_LIGHT_META";
      libraryId?: number;
      items: AssistLightMetaItem[];
    };

function isAssistLightMetaItem(value: unknown): value is AssistLightMetaItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<AssistLightMetaItem>;
  return (
    typeof item.bookId === "number" &&
    Number.isFinite(item.bookId) &&
    item.bookId > 0 &&
    typeof item.sourceUrl === "string" &&
    item.sourceUrl.trim().length > 0 &&
    item.site === "ao3"
  );
}

function isFanficMessage(message: unknown): message is ThinMessage {
  if (!message || typeof message !== "object" || !("type" in message))
    return false;
  const t = (message as { type: string }).type;
  return (
    t === "FANFIC_PING" ||
    t === "FANFIC_CHECK_NOW" ||
    t === "FANFIC_DRAIN_PENDING_PULLS" ||
    t === "FANFIC_PULL_UPDATE" ||
    t === "FANFIC_GET_POLL_STATUS" ||
    t === "FANFIC_GET_PULL_PROGRESS" ||
    t === "FANFIC_SET_POLL_INTERVAL" ||
    t === "FANFIC_ASSIST_LIGHT_META"
  );
}

/**
 * Phase 3 thin extension: Nest owns detect + Pull.
 * Keep message types for older BookOrbit clients, but return Nest-owns responses (no Chrome scrape/alarms).
 * AO3 Scan assist is the exception: fetch HTML with browser cookies, Nest still parses.
 */
async function handleFanficMessage(
  message: ThinMessage,
): Promise<Record<string, unknown>> {
  switch (message.type) {
    case "FANFIC_PING":
      return {
        ok: true,
        version: EXTENSION_VERSION,
        nestOwnsDetect: true,
        nestOwnsPull: true,
      };
    case "FANFIC_GET_POLL_STATUS":
      return {
        ok: true,
        nestOwnsDetect: true,
        status: {
          detail:
            "BookOrbit Nest owns daily/weekly detect. Use Scan FanFics in the library UI.",
        },
      };
    case "FANFIC_GET_PULL_PROGRESS":
      return { ok: true, nestOwnsPull: true, progress: null };
    case "FANFIC_SET_POLL_INTERVAL":
      return {
        ok: true,
        nestOwnsDetect: true,
        detail:
          "Schedule is configured on the BookOrbit server (Nest detect). Extension alarms are disabled.",
      };
    case "FANFIC_CHECK_NOW":
      return {
        ok: false,
        nestOwnsDetect: true,
        error:
          "Nest owns detect. Use Scan FanFics in BookOrbit (library header or book Details).",
      };
    case "FANFIC_DRAIN_PENDING_PULLS":
    case "FANFIC_PULL_UPDATE":
      return {
        ok: false,
        nestOwnsPull: true,
        error:
          "Nest owns Pull. Use Pull update in BookOrbit Details; the extension no longer scrapes or drains Pull.",
      };
    case "FANFIC_ASSIST_LIGHT_META": {
      const items = Array.isArray(message.items)
        ? message.items.filter(isAssistLightMetaItem)
        : [];
      if (items.length === 0) {
        return {
          ok: false,
          error:
            "FANFIC_ASSIST_LIGHT_META requires AO3 items with bookId + sourceUrl",
        };
      }
      // Accept immediately; process sequentially in the background.
      void runAssistLightMeta({ libraryId: message.libraryId, items })
        .then((result) => {
          console.info(
            "[Send to BookOrbit] assist light-meta finished",
            result,
          );
        })
        .catch((err) => {
          console.warn(
            "[Send to BookOrbit] assist light-meta crashed",
            err instanceof Error ? err.message : String(err),
          );
        });
      return {
        ok: true,
        accepted: true,
        count: items.length,
        version: EXTENSION_VERSION,
      };
    }
    default:
      return { ok: false, error: "Unknown fanfic message" };
  }
}

chrome.runtime.onInstalled.addListener(() => {
  console.info(
    "[Send to BookOrbit] installed",
    EXTENSION_VERSION,
    "(thin: Nest owns detect/Pull; AO3 Scan assist)",
  );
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
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
    return true;
  }

  if (isFanficMessage(message)) {
    void (async () => {
      try {
        sendResponse(await handleFanficMessage(message));
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
    return true;
  }

  return false;
});

/** BookOrbit web app → extension (externally_connectable origins). */
chrome.runtime.onMessageExternal.addListener(
  (message, _sender, sendResponse) => {
    if (!isFanficMessage(message)) {
      sendResponse({ ok: false, error: "Unsupported external message" });
      return false;
    }
    void (async () => {
      try {
        sendResponse(await handleFanficMessage(message));
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
    return true;
  },
);

void chrome.alarms.clearAll().catch(() => undefined);
