import { BookOrbitClient } from "../lib/bookorbit/client";
import { ensureHostPermission, loadSettings, saveSettings } from "../lib/bookorbit/settings";
import type { UploadCapabilitiesLibrary } from "../lib/bookorbit/types";
import { sendLinkToBookOrbit } from "../lib/send/pipeline";
import { detectWorkPage } from "../lib/sites/detect";
import type {
  ContentResponse,
  SeriesSnapshot,
  WorkSnapshot,
} from "../lib/sites/types";
import { POPUP_REQUIRED_IDS } from "./ids";

function el<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function on<K extends keyof HTMLElementEventMap>(
  target: HTMLElement | null | undefined,
  type: K,
  listener: (ev: HTMLElementEventMap[K]) => void,
): void {
  target?.addEventListener(type, listener);
}

function show(node: Element | null | undefined) {
  node?.classList.remove("hidden");
}
function hide(node: Element | null | undefined) {
  node?.classList.add("hidden");
}

function missingRequiredIds(): string[] {
  return POPUP_REQUIRED_IDS.filter((id) => !document.getElementById(id));
}

const statusEl = el<HTMLElement>("status");
const previewEl = el<HTMLElement>("preview");
const sourceEl = el<HTMLElement>("work-source");
const titleEl = el<HTMLElement>("work-title");
const authorsEl = el<HTMLElement>("work-authors");
const metaEl = el<HTMLElement>("work-meta");
const summaryEl = el<HTMLElement>("work-summary");
const scrapeWarningsEl = el<HTMLElement>("scrape-warnings");
const destinationEl = el<HTMLElement>("destination");
const destinationText = el<HTMLElement>("destination-text");
const folderEl = el<HTMLSelectElement>("folder");
const watchUpdatesEl = el<HTMLInputElement>("watch-updates");
const autoPullUpdatesEl = el<HTMLInputElement>("auto-pull-updates");
const sendBtn = el<HTMLButtonElement>("send");
const progressEl = el<HTMLElement>("progress");
const barFill = el<HTMLElement>("bar-fill");
const progressText = el<HTMLElement>("progress-text");
const successEl = el<HTMLElement>("success");
const bookIdEl = el<HTMLElement>("book-id");
const metaWarningsEl = el<HTMLElement>("meta-warnings");
const errorEl = el<HTMLElement>("error");
const errorText = el<HTMLElement>("error-text");
const openOptions = el<HTMLButtonElement>("open-options");

let snapshot: WorkSnapshot | null = null;
let seriesSnapshot: SeriesSnapshot | null = null;
let pageKind: "work" | "series" = "work";
let siteLabel = "supported site";
let libraryId: number | null = null;
let sendInFlight = false;
let pageUrl = "";

function setError(message: string) {
  if (errorText) errorText.textContent = message;
  show(errorEl);
  hide(successEl);
  if (statusEl && statusEl.textContent === "Detecting page…") {
    statusEl.textContent = "Setup needed.";
  }
}

function clearError() {
  hide(errorEl);
  if (errorText) errorText.textContent = "";
}

function openOptionsPage(e: Event) {
  e.preventDefault();
  void chrome.runtime.openOptionsPage();
}

function syncAutoPullToggle() {
  if (!watchUpdatesEl || !autoPullUpdatesEl) return;
  const watchOn = watchUpdatesEl.checked;
  autoPullUpdatesEl.disabled = !watchOn;
  if (!watchOn) autoPullUpdatesEl.checked = false;
}

function selectedWatchPrefs(): { enableFanficWatch: boolean; autoPull: boolean } {
  const enableFanficWatch = Boolean(watchUpdatesEl?.checked);
  const autoPull = enableFanficWatch && Boolean(autoPullUpdatesEl?.checked);
  return { enableFanficWatch, autoPull };
}

function applyWatchDefaults(watch: boolean, autoPull: boolean) {
  if (watchUpdatesEl) watchUpdatesEl.checked = watch;
  if (autoPullUpdatesEl) autoPullUpdatesEl.checked = watch && autoPull;
  syncAutoPullToggle();
}

async function getActiveTab(): Promise<chrome.tabs.Tab> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("No active tab");
  return tab;
}

async function sendToContent<T extends ContentResponse>(
  tabId: number,
  message: object,
): Promise<T> {
  try {
    return (await chrome.tabs.sendMessage(tabId, message)) as T;
  } catch {
    throw new Error(
      `Content script not reachable on this ${siteLabel} tab. Refresh the page and open the popup again.`,
    );
  }
}

function renderPreview(work: WorkSnapshot) {
  if (sourceEl) sourceEl.textContent = siteLabel;
  if (titleEl) titleEl.textContent = work.title;
  if (authorsEl) authorsEl.textContent = work.authors.join(", ");
  if (metaEl) {
    const chapterCount = work.chapters?.length ?? 0;
    const bits = [
      chapterCount ? `${chapterCount} chapter${chapterCount === 1 ? "" : "s"}` : "",
      work.wordCount ? `${work.wordCount.toLocaleString()} words` : "",
      work.complete === true ? "Complete" : work.complete === false ? "In progress" : "",
    ].filter(Boolean);
    metaEl.textContent = bits.join(" · ");
  }
  if (summaryEl) summaryEl.textContent = work.summary || "";
  if (scrapeWarningsEl) {
    if (work.scrapeWarnings?.length) {
      scrapeWarningsEl.textContent = work.scrapeWarnings.join(" ");
      show(scrapeWarningsEl);
    } else {
      hide(scrapeWarningsEl);
    }
  }
  show(previewEl);
}

function renderSeriesPreview(series: SeriesSnapshot) {
  if (sourceEl) sourceEl.textContent = siteLabel;
  if (titleEl) titleEl.textContent = series.seriesName;
  if (authorsEl) authorsEl.textContent = `${series.works.length} works`;
  if (metaEl) metaEl.textContent = series.works.map((w) => w.title).slice(0, 5).join(", ") + (series.works.length > 5 ? "…" : "");
  if (summaryEl) summaryEl.textContent = series.summary || "";
  if (scrapeWarningsEl) {
    if (series.scrapeWarnings?.length) {
      scrapeWarningsEl.textContent = series.scrapeWarnings.join(" ");
      show(scrapeWarningsEl);
    } else {
      hide(scrapeWarningsEl);
    }
  }
  show(previewEl);
}

function selectedFolderId(): number | null {
  if (!folderEl?.value) return null;
  const n = Number(folderEl.value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function persistSelectedFolder() {
  if (libraryId == null) return;
  await saveSettings({ lastFolderId: selectedFolderId() });
}

function renderDestination(lib: UploadCapabilitiesLibrary, preferredFolderId: number | null) {
  if (destinationText) destinationText.textContent = lib.name;
  if (!folderEl) return;
  folderEl.innerHTML = "";
  const none = document.createElement("option");
  none.value = "";
  none.textContent = "Library root";
  folderEl.appendChild(none);
  for (const folder of lib.folders ?? []) {
    const opt = document.createElement("option");
    opt.value = String(folder.id);
    opt.textContent = folder.name;
    folderEl.appendChild(opt);
  }
  if (preferredFolderId && (lib.folders ?? []).some((f) => f.id === preferredFolderId)) {
    folderEl.value = String(preferredFolderId);
  }
  show(destinationEl);
}

async function resolveDestination() {
  const settings = await loadSettings();
  if (!settings.apiKey.trim()) {
    throw new Error("No API key. Open Options and paste a BookOrbit write API key.");
  }
  await ensureHostPermission(settings.baseUrl);
  const client = new BookOrbitClient(settings.baseUrl, settings.apiKey.trim());
  const { missing } = await client.validateKey();
  if (missing.length) {
    throw new Error(`API key missing: ${missing.join(", ")}.`);
  }
  const caps = await client.getUploadCapabilities();
  const libraries = caps.libraries.filter(
    (l) => !l.allowedFormats.length || l.allowedFormats.map((f) => f.toLowerCase()).includes("epub"),
  );
  const lib = libraries.find((l) => l.id === settings.lastLibraryId);
  if (!lib) {
    throw new Error(
      "Saved library is missing or not writable with this key. Pick a library again in Options.",
    );
  }
  libraryId = lib.id;
  renderDestination(lib, settings.lastFolderId ?? null);
  applyWatchDefaults(settings.defaultWatchForUpdates, settings.defaultAutoPullUpdates);
}

async function handleSendClick() {
  clearError();
  hide(successEl);
  if (pageKind === "series" ? !seriesSnapshot : !pageUrl) return;
  if (libraryId == null) {
    setError("Choose a default library in Options before sending.");
    return;
  }
  if (!sendBtn || !progressEl || !barFill || !progressText) {
    setError("Popup UI incomplete — rebuild/reload the extension.");
    return;
  }

  sendInFlight = true;
  sendBtn.disabled = true;
  show(progressEl);
  barFill.style.width = "0%";
  progressText.textContent = "Sending to BookOrbit…";

  try {
    const destLibraryId = libraryId;
    const destFolderId = selectedFolderId();
    const { enableFanficWatch, autoPull } = selectedWatchPrefs();
    await saveSettings({ lastFolderId: destFolderId });

    if (pageKind === "series" && seriesSnapshot) {
      const works = seriesSnapshot.works;
      if (!works.length) throw new Error("Series has no works to send.");
      const bookIds: number[] = [];
      const notes: string[] = [...(seriesSnapshot.scrapeWarnings || [])];
      let anyOverwrite = false;

      for (let i = 0; i < works.length; i++) {
        const work = works[i]!;
        progressText.textContent = `Importing work ${i + 1}/${works.length}: ${work.title}`;
        barFill.style.width = `${Math.round((i / works.length) * 100)}%`;

        const result = await sendLinkToBookOrbit({
          libraryId: destLibraryId,
          folderId: destFolderId,
          url: work.url,
          enableFanficWatch,
          autoPull,
          onProgress: (stage, detail, percent) => {
            progressText.textContent = `Work ${i + 1}/${works.length}: ${detail || stage}`;
            if (typeof percent === "number") {
              const slice = 100 / works.length;
              barFill.style.width = `${Math.round(
                (i / works.length) * 100 + (Math.min(100, Math.max(0, percent)) / 100) * slice,
              )}%`;
            }
          },
        });
        bookIds.push(result.bookId);
        if (result.overwritten) anyOverwrite = true;
        notes.push(...result.metadataWarnings.map((w) => `${work.title}: ${w}`));
        if (result.overwritten) {
          notes.push(`${work.title}: updated existing book (Link match).`);
        }
      }

      barFill.style.width = "100%";
      hide(progressEl);
      if (bookIdEl) bookIdEl.textContent = bookIds.join(", ");
      if (metaWarningsEl) metaWarningsEl.textContent = notes.filter(Boolean).join(" ") || "";
      show(successEl);
      if (statusEl) {
        statusEl.textContent = anyOverwrite
          ? `Sent ${bookIds.length} series works (some updated).`
          : `Sent ${bookIds.length} series works.`;
      }
    } else {
      const url = snapshot?.sourceUrl || pageUrl;
      progressText.textContent = "BookOrbit is importing…";
      barFill.style.width = "20%";

      const tab = await getActiveTab();
      const onScrapeProgress = (message: { type?: string; stage?: string; detail?: string; percent?: number }) => {
        if (message?.type !== "SEND_PROGRESS" || message.stage !== "chapters") return;
        if (progressText) progressText.textContent = message.detail || "Fetching chapters…";
        if (typeof message.percent === "number" && barFill) {
          barFill.style.width = `${Math.round(40 + Math.min(100, Math.max(0, message.percent)) * 0.3)}%`;
        }
      };
      chrome.runtime.onMessage.addListener(onScrapeProgress);

      let result;
      try {
        result = await sendLinkToBookOrbit({
          libraryId: destLibraryId,
          folderId: destFolderId,
          url,
          enableFanficWatch,
          autoPull,
          onProgress: (stage, detail, percent) => {
            progressText.textContent = detail || stage;
            if (typeof percent === "number") {
              barFill.style.width = `${Math.round(Math.min(100, Math.max(0, percent)))}%`;
            }
          },
          scrapeAssistedWork: async () => {
            const fullRes = await sendToContent<ContentResponse>(tab.id!, {
              type: "GET_WORK_SNAPSHOT",
              includeChapterHtml: true,
            });
            if (!fullRes.ok || !("snapshot" in fullRes) || !fullRes.snapshot) {
              throw new Error(!fullRes.ok ? fullRes.error : "Failed to read FFN chapters from this tab");
            }
            snapshot = fullRes.snapshot;
            renderPreview(snapshot);
            return snapshot;
          },
        });
      } finally {
        chrome.runtime.onMessage.removeListener(onScrapeProgress);
      }

      barFill.style.width = "100%";
      hide(progressEl);
      if (bookIdEl) bookIdEl.textContent = String(result.bookId);
      const notes = [
        result.overwritten ? "Updated existing book (matched Link URL)." : "",
        result.assisted ? "Browser-assisted FFN (Nest was blocked by Cloudflare)." : "",
        ...(snapshot?.scrapeWarnings || []),
        ...result.metadataWarnings,
      ].filter(Boolean);
      if (metaWarningsEl) metaWarningsEl.textContent = notes.join(" ") || "";
      show(successEl);
      if (statusEl) {
        statusEl.textContent = result.assisted
          ? result.overwritten
            ? "Updated (browser-assisted)."
            : "Done (browser-assisted)."
          : result.overwritten
            ? "Updated existing book."
            : "Done.";
      }
    }
  } catch (err) {
    hide(progressEl);
    setError(err instanceof Error ? err.message : String(err));
    if (statusEl) statusEl.textContent = "Send failed.";
    if (sendBtn) sendBtn.disabled = false;
  } finally {
    sendInFlight = false;
  }
}

async function init() {
  try {
    const missing = missingRequiredIds();
    if (missing.length) {
      throw new Error(
        `Popup UI missing: ${missing.map((id) => `#${id}`).join(", ")}. Rebuild and reload the extension.`,
      );
    }

    on(openOptions, "click", openOptionsPage);
    on(folderEl, "change", () => {
      void persistSelectedFolder();
    });
    on(watchUpdatesEl, "change", () => {
      syncAutoPullToggle();
    });
    on(autoPullUpdatesEl, "change", () => {
      syncAutoPullToggle();
    });
    on(sendBtn, "click", () => {
      void handleSendClick();
    });

    const tab = await getActiveTab();
    pageUrl = tab.url ?? "";
    const detected = detectWorkPage(pageUrl);
    if (!detected) {
      if (statusEl) {
        statusEl.textContent =
          "Open an AO3 work/series, FanFiction.net, or Wattpad story page to send.";
      }
      return;
    }
    siteLabel = detected.label;
    pageKind = detected.kind;

    if (pageKind === "series") {
      if (statusEl) statusEl.textContent = `Reading ${siteLabel}…`;
      const metaRes = await sendToContent<ContentResponse>(tab.id!, {
        type: "GET_SERIES_SNAPSHOT",
        includeChapterHtml: false,
      });
      if (!metaRes.ok || !("series" in metaRes) || !metaRes.series) {
        throw new Error(!metaRes.ok ? metaRes.error : "Failed to read series");
      }
      seriesSnapshot = metaRes.series;
      renderSeriesPreview(seriesSnapshot);
    } else {
      if (statusEl) statusEl.textContent = `Reading ${siteLabel} metadata…`;
      try {
        const metaRes = await sendToContent<ContentResponse>(tab.id!, {
          type: "GET_WORK_SNAPSHOT",
          includeChapterHtml: false,
        });
        if (metaRes.ok && "snapshot" in metaRes && metaRes.snapshot) {
          snapshot = metaRes.snapshot;
          renderPreview(snapshot);
        }
      } catch {
        // Preview is optional — Nest import only needs the page URL.
        if (titleEl) titleEl.textContent = pageUrl;
        if (sourceEl) sourceEl.textContent = siteLabel;
        show(previewEl);
      }
    }

    if (statusEl) statusEl.textContent = "Loading destination…";
    await resolveDestination();
    const warnings =
      pageKind === "series" ? seriesSnapshot?.scrapeWarnings : snapshot?.scrapeWarnings;
    if (statusEl) {
      statusEl.textContent = warnings?.length
        ? "Ready — review warnings before sending."
        : pageKind === "series"
          ? `Ready to send ${seriesSnapshot?.works.length ?? 0} series works.`
          : "Ready to send.";
    }
    if (sendBtn) sendBtn.disabled = false;
  } catch (err) {
    if (statusEl) statusEl.textContent = "Setup needed.";
    setError(err instanceof Error ? err.message : String(err));
  }
}

void init();
