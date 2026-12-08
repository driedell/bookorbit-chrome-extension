import { loadSettings, type ExtensionSettings } from "../bookorbit/settings";
import { FANFIC_POLL_ALARM, type PollInterval } from "./types";

export function pollPeriodMinutes(interval: PollInterval): number {
  return interval === "weekly" ? 60 * 24 * 7 : 60 * 24;
}

/**
 * Create or replace the detect claim-backup alarm from settings.
 * Hybrid: Nest owns the deferred detect queue SoT; this alarm only asks Nest
 * for claimable work (or falls back to watches list). No pending-Pull drain.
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
  // Drop legacy pending-pull drain alarm from older builds (Nest owns Pull).
  await chrome.alarms.clear("fanfic-pending-pull").catch(() => undefined);
  return { pollInterval, periodInMinutes };
}

/** @deprecated Hybrid tip: Nest owns Pull; pending-pull alarm is not registered. */
export async function syncPendingPullAlarm(): Promise<{ periodInMinutes: number }> {
  await chrome.alarms.clear("fanfic-pending-pull").catch(() => undefined);
  return { periodInMinutes: 0 };
}

/** Register detect claim-backup alarm only (no Pull drain). */
export async function syncAllFanficAlarms(
  settings?: Pick<ExtensionSettings, "pollInterval">,
): Promise<void> {
  await syncFanficPollAlarm(settings);
}
