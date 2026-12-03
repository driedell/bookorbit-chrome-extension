import type { LightMetaSnapshot } from "./types";

const OFFSCREEN_PATH = "src/background/offscreen.html";
const OFFSCREEN_REASONS: chrome.offscreen.Reason[] = [
  "DOM_PARSER" as chrome.offscreen.Reason,
  "DOM_SCRAPING" as chrome.offscreen.Reason,
];
const OFFSCREEN_JUSTIFICATION =
  "Parse AO3 / FanFiction.net HTML (and Wattpad JSON) for light fanfic update checks without a tab.";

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

export async function offscreenLightMeta(url: string): Promise<LightMetaSnapshot> {
  await ensureOffscreenDocument();
  const res = await chrome.runtime.sendMessage({ type: "OFFSCREEN_LIGHT_META", url });
  if (!res?.ok) {
    throw new Error(res?.error || "Offscreen light meta failed");
  }
  return res.meta as LightMetaSnapshot;
}
