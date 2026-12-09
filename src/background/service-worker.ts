import {
  ensureHostPermission,
  loadSettings,
  saveSettings,
} from "../lib/bookorbit/settings";
import { scrapeRoyalRoadChaptersViaTabs } from "../lib/royalroad/tab-scrape";
import { syncAllFanficAlarms } from "../lib/update/alarms";
import {
  getPollStatus,
  runClaimPollBackup,
  runLightPoll,
} from "../lib/update/poll";
import { drainPendingPulls, wakeFanficPull } from "../lib/update/pull";
import { readPullProgress } from "../lib/update/pull-progress";
import {
  FANFIC_PENDING_PULL_ALARM,
  FANFIC_POLL_ALARM,
  type FanficRuntimeMessage,
  type PollInterval,
} from "../lib/update/types";

const EXTENSION_VERSION = chrome.runtime.getManifest().version;

function isFanficMessage(message: unknown): message is FanficRuntimeMessage {
  if (!message || typeof message !== "object" || !("type" in message))
    return false;
  const t = (message as { type: string }).type;
  return (
    t === "FANFIC_PING" ||
    t === "FANFIC_CHECK_NOW" ||
    t === "FANFIC_SCAN" ||
    t === "FANFIC_DRAIN_PENDING_PULLS" ||
    t === "FANFIC_PULL_UPDATE" ||
    t === "FANFIC_GET_POLL_STATUS" ||
    t === "FANFIC_GET_PULL_PROGRESS" ||
    t === "FANFIC_SET_POLL_INTERVAL"
  );
}

async function runPendingPullDrain(): Promise<void> {
  try {
    await drainPendingPulls();
  } catch (err) {
    console.warn("[Send to BookOrbit] pending pulls failed", err);
  }
}

/**
 * Hybrid tip: extension owns light-meta Scan + browser EPUB Send/Pull;
 * Nest owns watches / Pull queue enqueue / optional Upload Import from Link.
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
        nestOwnsPull: false,
        scanMessage: "FANFIC_SCAN",
      };
    case "FANFIC_GET_POLL_STATUS": {
      const settings = await loadSettings();
      const status = await getPollStatus();
      return {
        ok: true,
        nestOwnsDetect: false,
        nestOwnsPull: false,
        pollInterval: settings.pollInterval,
        status,
      };
    }
    case "FANFIC_GET_PULL_PROGRESS": {
      const progress = await readPullProgress(message.bookId);
      return { ok: true, nestOwnsPull: false, progress };
    }
    case "FANFIC_SET_POLL_INTERVAL": {
      const pollInterval = (
        message.pollInterval === "weekly" ? "weekly" : "daily"
      ) as PollInterval;
      await saveSettings({ pollInterval });
      await syncAllFanficAlarms({ pollInterval });
      return {
        ok: true,
        nestOwnsDetect: false,
        nestOwnsPull: false,
        pollInterval,
        detail:
          "Alarm polls Nest fanfic-detect claim as detect backup; pending-Pull drain runs every minute.",
      };
    }
    case "FANFIC_SCAN": {
      // Accept immediately so BookOrbit UI is not blocked; run light-meta in background.
      const libraryId =
        typeof message.libraryId === "number" &&
        Number.isFinite(message.libraryId)
          ? message.libraryId
          : undefined;
      void runLightPoll({ libraryId, preferClaim: true })
        .then(async (result) => {
          // report-update may auto-queue pullRequestedAt; drain without waiting for the 1m alarm.
          const pulls = await drainPendingPulls();
          console.info("[Send to BookOrbit] FANFIC_SCAN finished", {
            ...result,
            pulls: pulls.pulls,
            pullErrors: pulls.errors,
          });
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
        nestOwnsPull: false,
        libraryId,
        version: EXTENSION_VERSION,
      };
    }
    case "FANFIC_CHECK_NOW": {
      const light = await runLightPoll({
        bookId: message.bookId,
        preferClaim: true,
      });
      const pulls = await drainPendingPulls(
        message.bookId != null ? { bookId: message.bookId } : undefined,
      );
      return {
        ok: true,
        nestOwnsDetect: false,
        nestOwnsPull: false,
        checked: light.checked,
        updates: light.updates,
        errors: light.errors + pulls.errors,
        pulls: pulls.pulls,
        watchesAvailable: light.watchesAvailable,
        source: light.source,
        detail: light.detail,
      };
    }
    case "FANFIC_DRAIN_PENDING_PULLS": {
      const pulls = await drainPendingPulls(
        message.bookId != null ? { bookId: message.bookId } : undefined,
      );
      return {
        ok: true,
        nestOwnsPull: false,
        pulls: pulls.pulls,
        errors: pulls.errors,
        available: pulls.available,
      };
    }
    case "FANFIC_PULL_UPDATE": {
      if (!message.bookId) {
        return { ok: false, error: "bookId is required" };
      }
      const result = await wakeFanficPull({
        bookId: message.bookId,
        linkUrl: message.linkUrl,
        libraryId: message.libraryId,
      });
      return {
        ok: true,
        nestOwnsPull: false,
        bookId: result.bookId,
        fileId: result.fileId,
        replacedInPlace: result.replacedInPlace,
        filename: result.filename,
        resume: result.resume,
        fetchMode: result.fetchMode,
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
    "(hybrid: extension light-meta Scan + browser EPUB Send/Pull; Nest enqueue)",
  );
  void chrome.alarms.clear(FANFIC_POLL_ALARM).catch(() => undefined);
  void syncAllFanficAlarms().catch((err) =>
    console.warn("[Send to BookOrbit] alarm setup failed", err),
  );
  void runPendingPullDrain();
});

chrome.runtime.onStartup.addListener(() => {
  void syncAllFanficAlarms().catch((err) =>
    console.warn("[Send to BookOrbit] alarm setup failed", err),
  );
  void runPendingPullDrain();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === FANFIC_PENDING_PULL_ALARM) {
    void runPendingPullDrain();
    return;
  }
  if (alarm.name === FANFIC_POLL_ALARM) {
    // Backup wake: claim Nest detect queue until empty. Not a second SoT schedule.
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

  if (message?.type === "ROYALROAD_SCRAPE_CHAPTERS") {
    void (async () => {
      try {
        const chapters = Array.isArray(message.chapters)
          ? message.chapters
          : [];
        const filled = await scrapeRoyalRoadChaptersViaTabs(
          chapters.map(
            (
              c: { index?: number; title?: string; url?: string },
              i: number,
            ) => ({
              index: typeof c.index === "number" ? c.index : i + 1,
              title: typeof c.title === "string" ? c.title : `Chapter ${i + 1}`,
              url: String(c.url || ""),
            }),
          ),
          (detail, current, total) => {
            try {
              void chrome.runtime
                .sendMessage({
                  type: "SEND_PROGRESS",
                  stage: "chapters",
                  detail,
                  percent:
                    total > 0 ? Math.round((current / total) * 100) : undefined,
                  current,
                  total,
                })
                .catch(() => undefined);
            } catch {
              /* popup may be closed */
            }
          },
        );
        sendResponse({ ok: true, chapters: filled });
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

// Ensure alarms exist when SW wakes; kick a pending-pull drain so Pull is not stuck
// waiting for the Daily/Weekly detect-backup cadence.
void syncAllFanficAlarms()
  .then(() => runPendingPullDrain())
  .catch(() => undefined);
