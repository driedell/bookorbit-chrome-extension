import { loadSettings, type ExtensionSettings } from "../bookorbit/settings";
import {
  FANFIC_PENDING_PULL_ALARM,
  FANFIC_POLL_ALARM,
  PENDING_PULL_PERIOD_MINUTES,
  type PollInterval,
} from "./types";

export function pollPeriodMinutes(interval: PollInterval): number {
  return interval === "weekly" ? 60 * 24 * 7 : 60 * 24;
}

/**
 * Create or replace the detect claim-backup alarm from settings.
 * Nest owns the deferred detect queue SoT; this alarm only asks Nest for
 * claimable work (or falls back to watches list).
 */
export async function syncFanficPollAlarm(
  settings?: Pick<ExtensionSettings, "pollInterval">,
): Promise<{ pollInterval: PollInterval; periodInMinutes: number }> {
  const pollInterval = (settings ?? (await loadSettings())).pollInterval;
  const periodInMinutes = pollPeriodMinutes(pollInterval);
  await chrome.alarms.clear(FANFIC_POLL_ALARM);
  await chrome.alarms.create(FANFIC_POLL_ALARM, {
    periodInMinutes,
    delayInMinutes: 1,
  });
  return { pollInterval, periodInMinutes };
}

/**
 * Keep a 1-minute pending-pull drain alarm registered.
 * Detect polls stay Daily/Weekly; Pull queue must not wait on that cadence.
 */
export async function syncPendingPullAlarm(): Promise<{ periodInMinutes: number }> {
  const periodInMinutes = PENDING_PULL_PERIOD_MINUTES;
  await chrome.alarms.clear(FANFIC_PENDING_PULL_ALARM);
  await chrome.alarms.create(FANFIC_PENDING_PULL_ALARM, {
    periodInMinutes,
    delayInMinutes: periodInMinutes,
  });
  return { periodInMinutes };
}

/** Register both detect claim-backup and pending-pull drain alarms. */
export async function syncAllFanficAlarms(
  settings?: Pick<ExtensionSettings, "pollInterval">,
): Promise<void> {
  await syncFanficPollAlarm(settings);
  await syncPendingPullAlarm();
}
