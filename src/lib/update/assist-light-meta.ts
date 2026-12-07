import { BookOrbitClient } from "../bookorbit/client";
import { loadSettings } from "../bookorbit/settings";
import { ao3NavigateUrl } from "./ao3-navigate-url";

const ASSIST_GAP_MS = 300;

export type AssistLightMetaItem = {
  bookId: number;
  sourceUrl: string;
  site: "ao3";
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Fetch AO3 navigate HTML with the user's browser cookies and post to Nest.
 * Sequential + polite so we do not hammer AO3 from the extension either.
 */
export async function runAssistLightMeta(opts: {
  libraryId?: number;
  items: AssistLightMetaItem[];
}): Promise<{ attempted: number; succeeded: number; failed: number }> {
  const settings = await loadSettings();
  if (!settings.apiKey?.trim() || !settings.baseUrl?.trim()) {
    throw new Error(
      "BookOrbit API key / base URL not configured in extension Options.",
    );
  }
  const client = new BookOrbitClient(settings.baseUrl, settings.apiKey);

  let attempted = 0;
  let succeeded = 0;
  let failed = 0;

  for (let i = 0; i < opts.items.length; i++) {
    const item = opts.items[i]!;
    if (item.site !== "ao3") continue;
    attempted += 1;
    const fetchUrl = ao3NavigateUrl(item.sourceUrl);
    try {
      const res = await fetch(fetchUrl, {
        method: "GET",
        credentials: "include",
        redirect: "follow",
        headers: {
          Accept: "text/html,application/xhtml+xml",
        },
      });
      if (!res.ok) {
        throw new Error(`AO3 assist fetch HTTP ${res.status}`);
      }
      const html = await res.text();
      if (!html.trim()) throw new Error("AO3 assist fetch returned empty HTML");
      await client.reportAssistedLightMeta(item.bookId, {
        url: fetchUrl,
        html,
      });
      succeeded += 1;
    } catch (err) {
      failed += 1;
      console.warn(
        "[Send to BookOrbit] assist light-meta failed",
        item.bookId,
        err instanceof Error ? err.message : String(err),
      );
    }
    if (i < opts.items.length - 1) await sleep(ASSIST_GAP_MS);
  }

  return { attempted, succeeded, failed };
}
