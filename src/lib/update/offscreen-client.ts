import type { WorkSnapshot } from "../sites/types";
import type { LightMetaSnapshot } from "./types";

const OFFSCREEN_PATH = "src/background/offscreen.html";
const OFFSCREEN_REASONS: chrome.offscreen.Reason[] = [
  "DOM_PARSER" as chrome.offscreen.Reason,
  "DOM_SCRAPING" as chrome.offscreen.Reason,
];
const OFFSCREEN_JUSTIFICATION =
  "Parse AO3 / FanFiction.net / Royal Road HTML (and Wattpad JSON) for fanfic light checks and quiet AO3 Pull scrapes without a foreground tab.";

export class OffscreenUnsupportedError extends Error {
  readonly code = "UNSUPPORTED_OFFSCREEN" as const;
  constructor(message: string) {
    super(message);
    this.name = "OffscreenUnsupportedError";
  }
}

async function hasOffscreenDocument(): Promise<boolean> {
  if (!chrome.offscreen) return false;
  const contexts = await chrome.runtime.getContexts?.({
    contextTypes: ["OFFSCREEN_DOCUMENT" as chrome.runtime.ContextType],
  });
  if (contexts) {
    return contexts.some((c) => c.documentUrl?.includes("offscreen.html"));
  }
  return false;
}

export async function ensureOffscreenDocument(): Promise<void> {
  if (!chrome.offscreen?.createDocument) {
    throw new Error("chrome.offscreen is unavailable in this browser");
  }
  if (await hasOffscreenDocument()) return;
  try {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: OFFSCREEN_REASONS,
      justification: OFFSCREEN_JUSTIFICATION,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/already exists|only a single offscreen/i.test(msg)) return;
    throw err;
  }
}

export async function offscreenLightMeta(
  url: string,
): Promise<LightMetaSnapshot> {
  await ensureOffscreenDocument();
  const res = await chrome.runtime.sendMessage({
    type: "OFFSCREEN_LIGHT_META",
    url,
  });
  if (!res?.ok) {
    throw new Error(res?.error || "Offscreen light meta failed");
  }
  return res.meta as LightMetaSnapshot;
}

export type OffscreenFullScrapeProgress = {
  stage: string;
  detail?: string;
  percent?: number;
  current?: number;
  total?: number;
};

/**
 * Quiet full scrape via offscreen document (AO3 today).
 * Throws OffscreenUnsupportedError for FFN/Wattpad so Pull can fall back to a background tab.
 */
export async function offscreenFullScrape(
  url: string,
  onProgress?: (p: OffscreenFullScrapeProgress) => void,
): Promise<WorkSnapshot> {
  await ensureOffscreenDocument();

  const listener = (message: unknown) => {
    if (!message || typeof message !== "object") return;
    const msg = message as Record<string, unknown>;
    if (msg.type !== "OFFSCREEN_FULL_SCRAPE_PROGRESS") return;
    onProgress?.({
      stage: typeof msg.stage === "string" ? msg.stage : "scrape",
      detail: typeof msg.detail === "string" ? msg.detail : undefined,
      percent: typeof msg.percent === "number" ? msg.percent : undefined,
      current: typeof msg.current === "number" ? msg.current : undefined,
      total: typeof msg.total === "number" ? msg.total : undefined,
    });
  };
  chrome.runtime.onMessage.addListener(listener);

  try {
    const res = await chrome.runtime.sendMessage({
      type: "OFFSCREEN_FULL_SCRAPE",
      url,
    });
    if (!res?.ok) {
      if (res?.code === "UNSUPPORTED_OFFSCREEN") {
        throw new OffscreenUnsupportedError(
          res.error || "Offscreen full scrape unsupported",
        );
      }
      throw new Error(res?.error || "Offscreen full scrape failed");
    }
    return res.snapshot as WorkSnapshot;
  } finally {
    chrome.runtime.onMessage.removeListener(listener);
  }
}
