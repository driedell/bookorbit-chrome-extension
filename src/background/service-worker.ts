import { ensureHostPermission, loadSettings, saveSettings } from "../lib/bookorbit/settings";
import { syncFanficPollAlarm } from "../lib/update/alarms";
import { getPollStatus, runLightPoll } from "../lib/update/poll";
import { drainPendingPulls, pullFanficUpdate } from "../lib/update/pull";
import {
  FANFIC_POLL_ALARM,
  type FanficRuntimeMessage,
  type PollInterval,
} from "../lib/update/types";

const EXTENSION_VERSION = chrome.runtime.getManifest().version;

async function runScheduledWork(): Promise<void> {
  try {
    await runLightPoll();
  } catch (err) {
    console.warn("[Send to BookOrbit] light poll failed", err);
  }
  try {
    await drainPendingPulls();
  } catch (err) {
    console.warn("[Send to BookOrbit] pending pulls failed", err);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  console.info("[Send to BookOrbit] installed", EXTENSION_VERSION);
  void syncFanficPollAlarm().catch((err) =>
    console.warn("[Send to BookOrbit] alarm setup failed", err),
  );
});

chrome.runtime.onStartup.addListener(() => {
  void syncFanficPollAlarm().catch((err) =>
    console.warn("[Send to BookOrbit] alarm setup failed", err),
  );
  void runScheduledWork();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== FANFIC_POLL_ALARM) return;
  void runScheduledWork();
});

function isFanficMessage(message: unknown): message is FanficRuntimeMessage {
  if (!message || typeof message !== "object" || !("type" in message)) return false;
  const t = (message as { type: string }).type;
  return (
    t === "FANFIC_PING" ||
    t === "FANFIC_CHECK_NOW" ||
    t === "FANFIC_PULL_UPDATE" ||
    t === "FANFIC_GET_POLL_STATUS" ||
    t === "FANFIC_SET_POLL_INTERVAL"
  );
}

async function handleFanficMessage(
  message: FanficRuntimeMessage,
): Promise<Record<string, unknown>> {
  switch (message.type) {
    case "FANFIC_PING":
      return { ok: true, version: EXTENSION_VERSION };
    case "FANFIC_GET_POLL_STATUS": {
      const settings = await loadSettings();
      const status = await getPollStatus();
      return { ok: true, pollInterval: settings.pollInterval, status };
    }
    case "FANFIC_SET_POLL_INTERVAL": {
      const pollInterval = (message.pollInterval === "weekly" ? "weekly" : "daily") as PollInterval;
      await saveSettings({ pollInterval });
      await syncFanficPollAlarm({ pollInterval });
      return { ok: true, pollInterval };
    }
    case "FANFIC_CHECK_NOW": {
      const light = await runLightPoll(
        message.bookId != null ? { bookId: message.bookId } : undefined,
      );
      const pulls = await drainPendingPulls();
      return {
        ok: true,
        checked: light.checked,
        updates: light.updates,
        errors: light.errors + pulls.errors,
        pulls: pulls.pulls,
        watchesAvailable: light.watchesAvailable,
        detail: light.detail,
      };
    }
    case "FANFIC_PULL_UPDATE": {
      if (!message.bookId || !message.linkUrl || !message.libraryId) {
        return { ok: false, error: "bookId, linkUrl, and libraryId are required" };
      }
      const result = await pullFanficUpdate({
        bookId: message.bookId,
        linkUrl: message.linkUrl,
        libraryId: message.libraryId,
      });
      return {
        ok: true,
        bookId: result.bookId,
        fileId: result.fileId,
        replacedInPlace: result.replacedInPlace,
        filename: result.filename,
        resume: result.resume,
      };
    }
    default:
      return { ok: false, error: "Unknown fanfic message" };
  }
}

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

// Ensure alarm exists when SW wakes.
void syncFanficPollAlarm().catch(() => undefined);
