import type { PollInterval } from "../update/types";

export const DEFAULT_BASE_URL = "http://localhost:3000";
export const DEFAULT_POLL_INTERVAL: PollInterval = "daily";
/** Default Watch for updates on Send when a Link URL is present. */
export const DEFAULT_WATCH_FOR_UPDATES = true;
/** Default Automatically pull updates on Send (requires Watch). */
export const DEFAULT_AUTO_PULL_UPDATES = false;

export interface ExtensionSettings {
  baseUrl: string;
  apiKey: string;
  lastLibraryId?: number;
  lastFolderId?: number | null;
  /** Light meta poll cadence (chrome.alarms). */
  pollInterval: PollInterval;
  /**
   * Options default: enable Fanfic Watch on Send when Link is present.
   * Popup can override per Send.
   */
  defaultWatchForUpdates: boolean;
  /**
   * Options default: set autoPull on the watch created/updated on Send.
   * Requires Watch; ignored when Watch is off.
   */
  defaultAutoPullUpdates: boolean;
}

const STORAGE_KEYS = {
  baseUrl: "baseUrl",
  apiKey: "apiKey",
  lastLibraryId: "lastLibraryId",
  lastFolderId: "lastFolderId",
  pollInterval: "pollInterval",
  defaultWatchForUpdates: "defaultWatchForUpdates",
  defaultAutoPullUpdates: "defaultAutoPullUpdates",
} as const;

export function normalizeBool(raw: unknown, fallback: boolean): boolean {
  return typeof raw === "boolean" ? raw : fallback;
}

export function normalizePollInterval(raw: unknown): PollInterval {
  return raw === "weekly" ? "weekly" : "daily";
}

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_BASE_URL;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("Base URL must be http or https");
    }
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    throw new Error("Invalid base URL");
  }
}

export async function loadSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.sync.get([
    STORAGE_KEYS.baseUrl,
    STORAGE_KEYS.apiKey,
    STORAGE_KEYS.lastLibraryId,
    STORAGE_KEYS.lastFolderId,
    STORAGE_KEYS.pollInterval,
    STORAGE_KEYS.defaultWatchForUpdates,
    STORAGE_KEYS.defaultAutoPullUpdates,
  ]);
  const defaultWatchForUpdates = normalizeBool(
    stored.defaultWatchForUpdates,
    DEFAULT_WATCH_FOR_UPDATES,
  );
  const defaultAutoPullUpdates =
    defaultWatchForUpdates &&
    normalizeBool(stored.defaultAutoPullUpdates, DEFAULT_AUTO_PULL_UPDATES);
  return {
    baseUrl: typeof stored.baseUrl === "string" && stored.baseUrl ? stored.baseUrl : DEFAULT_BASE_URL,
    apiKey: typeof stored.apiKey === "string" ? stored.apiKey : "",
    lastLibraryId: typeof stored.lastLibraryId === "number" ? stored.lastLibraryId : undefined,
    lastFolderId:
      stored.lastFolderId === null || typeof stored.lastFolderId === "number"
        ? (stored.lastFolderId as number | null)
        : undefined,
    pollInterval: normalizePollInterval(stored.pollInterval),
    defaultWatchForUpdates,
    defaultAutoPullUpdates,
  };
}

export async function saveSettings(partial: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const current = await loadSettings();
  const next: ExtensionSettings = {
    ...current,
    ...partial,
  };
  if (partial.baseUrl !== undefined) {
    next.baseUrl = normalizeBaseUrl(partial.baseUrl);
  }
  if (partial.pollInterval !== undefined) {
    next.pollInterval = normalizePollInterval(partial.pollInterval);
  }
  if (partial.defaultWatchForUpdates !== undefined) {
    next.defaultWatchForUpdates = Boolean(partial.defaultWatchForUpdates);
  }
  if (partial.defaultAutoPullUpdates !== undefined) {
    next.defaultAutoPullUpdates = Boolean(partial.defaultAutoPullUpdates);
  }
  // Auto-pull requires Watch.
  if (!next.defaultWatchForUpdates) {
    next.defaultAutoPullUpdates = false;
  }
  await chrome.storage.sync.set({
    [STORAGE_KEYS.baseUrl]: next.baseUrl,
    [STORAGE_KEYS.apiKey]: next.apiKey,
    [STORAGE_KEYS.lastLibraryId]: next.lastLibraryId ?? null,
    [STORAGE_KEYS.lastFolderId]: next.lastFolderId ?? null,
    [STORAGE_KEYS.pollInterval]: next.pollInterval,
    [STORAGE_KEYS.defaultWatchForUpdates]: next.defaultWatchForUpdates,
    [STORAGE_KEYS.defaultAutoPullUpdates]: next.defaultAutoPullUpdates,
  });
  return next;
}

/** True when optional host access for this BookOrbit origin is already granted. */
export async function hasHostPermission(baseUrl: string): Promise<boolean> {
  const origin = `${new URL(normalizeBaseUrl(baseUrl)).origin}/*`;
  return chrome.permissions.contains({ origins: [origin] });
}

/**
 * Ensure the extension can call the configured BookOrbit origin.
 * Background alarms must use `requestIfMissing: false` (no user gesture).
 */
export async function ensureHostPermission(
  baseUrl: string,
  opts?: { requestIfMissing?: boolean },
): Promise<void> {
  const origin = `${new URL(normalizeBaseUrl(baseUrl)).origin}/*`;
  const have = await chrome.permissions.contains({ origins: [origin] });
  if (have) return;
  if (opts?.requestIfMissing === false) {
    throw new Error(
      `Host permission not granted for ${origin}. Open Options, set Base URL, and click Test connection.`,
    );
  }
  const granted = await chrome.permissions.request({ origins: [origin] });
  if (!granted) {
    throw new Error(`Host permission denied for ${origin}. Grant access when prompted.`);
  }
}
