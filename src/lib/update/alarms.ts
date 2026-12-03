import { loadSettings, type ExtensionSettings } from "../bookorbit/settings";
import { FANFIC_POLL_ALARM, type PollInterval } from "./types";

export function pollPeriodMinutes(interval: PollInterval): number {
  return interval === "weekly" ? 60 * 24 * 7 : 60 * 24;
}

/** Create or replace the light-check alarm from current (or provided) settings. */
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
