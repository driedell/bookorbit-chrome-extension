import { ensureHostPermission, loadSettings, saveSettings } from "../lib/bookorbit/settings";
import {
  runAssistLightMeta,
  type AssistLightMetaItem,
} from "../lib/update/assist-light-meta";
import { syncFanficPollAlarm } from "../lib/update/alarms";
import { getPollStatus, runClaimPollBackup, runLightPoll } from "../lib/update/poll";
import {
  FANFIC_POLL_ALARM,
  type FanficRuntimeMessage,
  type PollInterval,
} from "../lib/update/types";

const EXTENSION_VERSION = chrome.runtime.getManifest().version;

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

function isFanficMessage(message: unknown): message is FanficRuntimeMessage {
  if (!message || typeof message !== "object" || !("type" in message)) return false;
  const t = (message as { type: string }).type;
  return (
    t === "FANFIC_PING" ||
    t === "FANFIC_CHECK_NOW" ||
    t === "FANFIC_SCAN" ||
    t === "FANFIC_DRAIN_PENDING_PULLS" ||
    t === "FANFIC_PULL_UPDATE" ||
    t === "FANFIC_GET_POLL_STATUS" ||
    t === "FANFIC_GET_PULL_PROGRESS" ||
    t === "FANFIC_SET_POLL_INTERVAL" ||
    t === "FANFIC_ASSIST_LIGHT_META"
  );
}

/**
 * Hybrid tip: extension owns light-meta Scan/detect; Nest owns Pull/EPUB/Import.
 * FANFIC_SCAN wakes Scan FanFics; FANFIC_PULL_UPDATE stays nestOwnsPull no-op.
 */
async function handleFanficMessage(
  message: FanficRuntimeMessage,
): Promise<Record<string, unknown>> {
  switch (message.type) {
    case "FANFIC_PING":
      return {
        ok: true,
        version: EXTENSION_VERSION,
        nestOwnsDetect: false,
        nestOwnsPull: true,
        scanMessage: "FANFIC_SCAN",
      };
    case "FANFIC_GET_POLL_STATUS": {
      const settings = await loadSettings();
      const status = await getPollStatus();
      return {
        ok: true,
        nestOwnsDetect: false,
        nestOwnsPull: true,
        pollInterval: settings.pollInterval,
        status,
      };
    }
    case "FANFIC_GET_PULL_PROGRESS":
      return { ok: true, nestOwnsPull: true, progress: null };
    case "FANFIC_SET_POLL_INTERVAL": {
      const pollInterval = (
        message.pollInterval === "weekly" ? "weekly" : "daily"
      ) as PollInterval;
      await saveSettings({ pollInterval });
      await syncFanficPollAlarm({ pollInterval });
      return {
        ok: true,
        nestOwnsDetect: false,
        pollInterval,
        detail:
          "Alarm polls Nest fanfic-detect claim (or watches list) as detect backup. Nest owns Pull.",
      };
    }
    case "FANFIC_SCAN": {
      // Accept immediately so BookOrbit UI is not blocked; run light-meta in background.
      const libraryId =
        typeof message.libraryId === "number" && Number.isFinite(message.libraryId)
          ? message.libraryId
          : undefined;
      void runLightPoll({ libraryId, preferClaim: true })
        .then((result) => {
          console.info("[Send to BookOrbit] FANFIC_SCAN finished", result);
        })
        .catch((err) => {
          console.warn(
            "[Send to BookOrbit] FANFIC_SCAN failed",
            err instanceof Error ? err.message : String(err),
          );
        });
      return {
        ok: true,
        accepted: true,
        nestOwnsDetect: false,
        nestOwnsPull: true,
        libraryId,
        version: EXTENSION_VERSION,
      };
    }
    case "FANFIC_CHECK_NOW": {
      const light = await runLightPoll({
        bookId: message.bookId,
        preferClaim: true,
      });
      return {
        ok: true,
        nestOwnsDetect: false,
        nestOwnsPull: true,
        checked: light.checked,
        updates: light.updates,
        errors: light.errors,
        pulls: 0,
        watchesAvailable: light.watchesAvailable,
        source: light.source,
        detail: light.detail,
      };
    }
    case "FANFIC_DRAIN_PENDING_PULLS":
    case "FANFIC_PULL_UPDATE":
      return {
        ok: false,
        nestOwnsPull: true,
        error:
          "Nest owns Pull. Use Pull update in BookOrbit Details; the hybrid extension does not scrape or drain Pull.",
      };
    case "FANFIC_ASSIST_LIGHT_META": {
      // Legacy Nest-first assist path; hybrid Scan prefers FANFIC_SCAN.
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
      void runAssistLightMeta({ libraryId: message.libraryId, items })
        .then((result) => {
          console.info("[Send to BookOrbit] assist light-meta finished", result);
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
    "(hybrid: extension light-meta Scan; Nest Pull)",
  );
  void chrome.alarms.clear(FANFIC_POLL_ALARM).catch(() => undefined);
  void syncFanficPollAlarm().catch((err) =>
    console.warn("[Send to BookOrbit] alarm setup failed", err),
  );
});

chrome.runtime.onStartup.addListener(() => {
  void syncFanficPollAlarm().catch((err) =>
    console.warn("[Send to BookOrbit] alarm setup failed", err),
  );
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === FANFIC_POLL_ALARM) {
    // Backup wake: claim Nest detect queue (or watches list). Not a second SoT schedule.
    void runClaimPollBackup().catch((err) =>
      console.warn(
        "[Send to BookOrbit] claim poll backup failed",
        err instanceof Error ? err.message : String(err),
      ),
    );
  }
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
chrome.runtime.onMessageExternal.addListener((message, _sender, sendResponse) => {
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
});

void syncFanficPollAlarm().catch(() => undefined);
