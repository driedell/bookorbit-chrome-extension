import type { PollInterval } from "../update/types";

export const DEFAULT_BASE_URL = "http://localhost:3000";
export const DEFAULT_POLL_INTERVAL: PollInterval = "daily";

export interface ExtensionSettings {
  baseUrl: string;
  apiKey: string;
  lastLibraryId?: number;
  lastFolderId?: number | null;
  /** Light meta poll cadence (chrome.alarms). */
  pollInterval: PollInterval;
}

const STORAGE_KEYS = {
  baseUrl: "baseUrl",
  apiKey: "apiKey",
  lastLibraryId: "lastLibraryId",
  lastFolderId: "lastFolderId",
  pollInterval: "pollInterval",
} as const;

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
  ]);
  return {
    baseUrl: typeof stored.baseUrl === "string" && stored.baseUrl ? stored.baseUrl : DEFAULT_BASE_URL,
    apiKey: typeof stored.apiKey === "string" ? stored.apiKey : "",
    lastLibraryId: typeof stored.lastLibraryId === "number" ? stored.lastLibraryId : undefined,
    lastFolderId:
      stored.lastFolderId === null || typeof stored.lastFolderId === "number"
        ? (stored.lastFolderId as number | null)
        : undefined,
    pollInterval: normalizePollInterval(stored.pollInterval),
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
  await chrome.storage.sync.set({
    [STORAGE_KEYS.baseUrl]: next.baseUrl,
    [STORAGE_KEYS.apiKey]: next.apiKey,
    [STORAGE_KEYS.lastLibraryId]: next.lastLibraryId ?? null,
    [STORAGE_KEYS.lastFolderId]: next.lastFolderId ?? null,
    [STORAGE_KEYS.pollInterval]: next.pollInterval,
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
