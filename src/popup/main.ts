import { BookOrbitClient } from "../lib/bookorbit/client";
import { ensureHostPermission, loadSettings, saveSettings } from "../lib/bookorbit/settings";
import type { UploadCapabilitiesLibrary } from "../lib/bookorbit/types";
import { sendWorkToBookOrbit } from "../lib/send/pipeline";
import { detectWorkPage } from "../lib/sites/detect";
import { applySeriesMembershipFromSnapshot } from "../lib/sites/series-membership";
import type {
  ContentResponse,
  ExtensionMessage,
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
const checkUpdatesBtn = el<HTMLButtonElement>("check-updates");

let snapshot: WorkSnapshot | null = null;
let seriesSnapshot: SeriesSnapshot | null = null;
let pageKind: "work" | "series" = "work";
let siteLabel = "supported site";
let libraryId: number | null = null;
let sendInFlight = false;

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

type CheckNowResponse = {
  ok?: boolean;
  error?: string;
  checked?: number;
  updates?: number;
  errors?: number;
  pulls?: number;
  detail?: string;
  watchesAvailable?: boolean;
};

/** Popup status for FANFIC_CHECK_NOW — detect-only; omit pull count. */
function formatCheckStatusSummary(res: CheckNowResponse): string {
  const checked = res.checked ?? 0;
  const updates = res.updates ?? 0;
  const errors = res.errors ?? 0;
  const filesLabel = checked === 1 ? "1 file" : `${checked} files`;
  const updatesLabel =
    updates === 1 ? "1 update available" : `${updates} updates available`;
  const errorHint =
    errors > 0 ? (errors === 1 ? ", 1 error" : `, ${errors} errors`) : "";
  const detail = res.detail ? ` ${res.detail}` : "";
  const summary = `Checked ${filesLabel}, ${updatesLabel}${errorHint}.${detail}`;
  if (updates > 0) {
    return `${summary}\nRefresh your BookOrbit library to see which books have an update available.`;
  }
  return summary;
}

async function handleCheckUpdatesClick() {
  if (!checkUpdatesBtn || sendInFlight) return;
  checkUpdatesBtn.disabled = true;
  if (statusEl) statusEl.textContent = "Checking watched books (light meta only)…";
  try {
    const res = (await chrome.runtime.sendMessage({ type: "FANFIC_CHECK_NOW" })) as
      | CheckNowResponse
      | undefined;
    if (!res?.ok) {
      const msg = res?.error || "Check for updates failed.";
      if (statusEl) statusEl.textContent = msg;
      setError(msg);
      return;
    }
    clearError();
    if (statusEl) {
      statusEl.textContent =
        res.watchesAvailable === false
          ? "BookOrbit watches API not ready yet — nothing to check."
          : formatCheckStatusSummary(res);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (statusEl) statusEl.textContent = msg;
    setError(msg);
  } finally {
    checkUpdatesBtn.disabled = false;
  }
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
  const bits = [
    `${work.chapters.length} chapter${work.chapters.length === 1 ? "" : "s"}`,
    work.rating,
    work.complete === true ? "Complete" : work.complete === false ? "WIP" : undefined,
    work.wordCount ? `${work.wordCount.toLocaleString()} words` : undefined,
  ].filter(Boolean);
  if (metaEl) metaEl.textContent = bits.join(" · ");
  if (summaryEl) summaryEl.textContent = work.summary || "No summary.";
  if (scrapeWarningsEl) {
    if (work.scrapeWarnings?.length) {
      scrapeWarningsEl.textContent = work.scrapeWarnings.join(" ");
      show(scrapeWarningsEl);
    } else {
      scrapeWarningsEl.textContent = "";
      hide(scrapeWarningsEl);
    }
  }
  show(previewEl);
}

function renderSeriesPreview(series: SeriesSnapshot) {
  if (sourceEl) sourceEl.textContent = siteLabel;
  if (titleEl) titleEl.textContent = series.seriesName;
  const authorSet = new Set<string>();
  for (const w of series.works) for (const a of w.authors) authorSet.add(a);
  if (authorsEl) authorsEl.textContent = [...authorSet].join(", ") || "Various";
  if (metaEl) {
    metaEl.textContent = `${series.works.length} work${series.works.length === 1 ? "" : "s"} in series`;
  }
  const workLines = series.works
    .map((w) => `${w.seriesIndex}. ${w.title}`)
    .slice(0, 8)
    .join(" · ");
  const more = series.works.length > 8 ? ` · +${series.works.length - 8} more` : "";
  if (summaryEl) {
    summaryEl.textContent =
      (series.summary ? series.summary + "\n\n" : "") + workLines + more || "No summary.";
  }
  if (scrapeWarningsEl) {
    if (series.scrapeWarnings?.length) {
      scrapeWarningsEl.textContent = series.scrapeWarnings.join(" ");
      show(scrapeWarningsEl);
    } else {
      scrapeWarningsEl.textContent = "";
      hide(scrapeWarningsEl);
    }
  }
  show(previewEl);
  if (sendBtn) sendBtn.textContent = `Send ${series.works.length} works to BookOrbit`;
}

function selectedFolderId(): number | null {
  if (!folderEl?.value) return null;
  return Number(folderEl.value);
}

function renderFolderOptions(lib: UploadCapabilitiesLibrary, preferredFolderId?: number | null) {
  if (!folderEl) return;
  folderEl.innerHTML = "";
  const none = document.createElement("option");
  none.value = "";
  none.textContent = lib.folders.length ? "Default / none" : "No folders";
  folderEl.appendChild(none);
  for (const folder of lib.folders) {
    const opt = document.createElement("option");
    opt.value = String(folder.id);
    opt.textContent = folder.name;
    folderEl.appendChild(opt);
  }
  if (preferredFolderId != null && lib.folders.some((f) => f.id === preferredFolderId)) {
    folderEl.value = String(preferredFolderId);
  } else {
    folderEl.value = "";
  }
  folderEl.disabled = !lib.folders.length;
}

function renderDestination(lib: UploadCapabilitiesLibrary, preferredFolderId?: number | null) {
  if (destinationText) destinationText.textContent = lib.name;
  renderFolderOptions(lib, preferredFolderId);
  show(destinationEl);
}

async function persistSelectedFolder() {
  await saveSettings({ lastFolderId: selectedFolderId() });
}

async function resolveDestination() {
  const settings = await loadSettings();
  if (!settings.apiKey.trim()) {
    throw new Error("Configure your BookOrbit API key in Options first.");
  }
  if (settings.lastLibraryId == null) {
    throw new Error("Choose a default library in Options before sending.");
  }
  await ensureHostPermission(settings.baseUrl);
  const client = new BookOrbitClient(settings.baseUrl, settings.apiKey.trim());
  const { missing } = await client.validateKey();
  if (missing.length) {
    throw new Error(`API key missing permissions: ${missing.join(", ")}`);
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
  if (pageKind === "series" ? !seriesSnapshot : !snapshot) return;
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
  if (checkUpdatesBtn) checkUpdatesBtn.disabled = true;
  show(progressEl);
  barFill.style.width = "0%";
  progressText.textContent =
    pageKind === "series" ? "Fetching series works…" : "Fetching chapters…";

  const onScrapeProgress = (message: ExtensionMessage) => {
    if (message.type !== "SEND_PROGRESS" || message.stage !== "chapters") return;
    if (progressText) progressText.textContent = message.detail || "Fetching…";
    if (typeof message.percent === "number" && barFill) {
      barFill.style.width = `${Math.round(Math.min(100, Math.max(0, message.percent)) * 0.5)}%`;
    }
  };
  chrome.runtime.onMessage.addListener(onScrapeProgress);

  try {
    const tab = await getActiveTab();
    const destLibraryId = libraryId;
    const destFolderId = selectedFolderId();
    const { enableFanficWatch, autoPull } = selectedWatchPrefs();
    await saveSettings({ lastFolderId: destFolderId });

    if (pageKind === "series") {
      const fullRes = await sendToContent<ContentResponse>(tab.id!, {
        type: "GET_SERIES_SNAPSHOT",
        includeChapterHtml: true,
      });
      if (!fullRes.ok || !("series" in fullRes) || !fullRes.works?.length) {
        throw new Error(!fullRes.ok ? fullRes.error : "Failed to fetch series works");
      }
      seriesSnapshot = fullRes.series;
      const works = fullRes.works;
      renderSeriesPreview(seriesSnapshot);

      const bookIds: number[] = [];
      const notes: string[] = [...(seriesSnapshot.scrapeWarnings || [])];
      let anyMetaFail = false;
      let anyOverwrite = false;

      for (let i = 0; i < works.length; i++) {
        const work = applySeriesMembershipFromSnapshot(works[i], seriesSnapshot!, i);
        if (!work.seriesName || !work.seriesIndex) {
          throw new Error(
            `Refusing to upload “${work.title}” without seriesName/seriesIndex (series batch).`,
          );
        }
        const workBase = 50 + Math.round((i / works.length) * 50);
        progressText.textContent = `Uploading work ${i + 1}/${works.length}: ${work.title}`;
        barFill.style.width = `${workBase}%`;

        const result = await sendWorkToBookOrbit({
          libraryId: destLibraryId,
          folderId: destFolderId,
          work,
          enableFanficWatch,
          autoPull,
          onProgress: (stage, detail, percent) => {
            progressText.textContent = `Work ${i + 1}/${works.length}: ${detail || stage}`;
            if (typeof percent === "number") {
              const slice = 50 / works.length;
              barFill.style.width = `${Math.round(
                50 + (i / works.length) * 50 + (Math.min(100, Math.max(0, percent)) / 100) * slice,
              )}%`;
            }
          },
        });
        bookIds.push(result.bookId);
        if (result.overwritten) anyOverwrite = true;
        if (result.metadataFailed) anyMetaFail = true;
        notes.push(...result.metadataWarnings.map((w) => `${work.title}: ${w}`));
        if (result.metadataFailed) {
          notes.push(`${work.title}: EPUB uploaded but metadata update failed.`);
        }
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
        statusEl.textContent = anyMetaFail
          ? `Sent ${bookIds.length} works; some metadata incomplete.`
          : anyOverwrite
            ? `Sent ${bookIds.length} series works (some updated).`
            : `Sent ${bookIds.length} series works.`;
      }
    } else {
      const fullRes = await sendToContent<ContentResponse>(tab.id!, {
        type: "GET_WORK_SNAPSHOT",
        includeChapterHtml: true,
      });
      if (!fullRes.ok || !("snapshot" in fullRes) || !fullRes.snapshot) {
        throw new Error(!fullRes.ok ? fullRes.error : "Failed to fetch chapters");
      }
      snapshot = fullRes.snapshot;
      renderPreview(snapshot);
      progressText.textContent = "Preparing upload…";
      barFill.style.width = "50%";

      const result = await sendWorkToBookOrbit({
        libraryId: destLibraryId,
        folderId: destFolderId,
        work: snapshot,
        enableFanficWatch,
        autoPull,
        onProgress: (stage, detail, percent) => {
          progressText.textContent = detail || stage;
          if (typeof percent === "number") {
            barFill.style.width = `${Math.round(50 + Math.min(100, Math.max(0, percent)) * 0.5)}%`;
          }
        },
      });

      barFill.style.width = "100%";
      hide(progressEl);
      if (bookIdEl) bookIdEl.textContent = String(result.bookId);
      const notes = [
        result.overwritten ? "Updated existing book (matched Link URL)." : "",
        result.metadataFailed ? "EPUB uploaded, but metadata update failed — see details below." : "",
        ...(snapshot.scrapeWarnings || []),
        ...result.metadataWarnings,
      ].filter(Boolean);
      if (metaWarningsEl) metaWarningsEl.textContent = notes.join(" ") || "";
      show(successEl);
      if (statusEl) {
        statusEl.textContent = result.metadataFailed
          ? "Uploaded; metadata incomplete."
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
    if (checkUpdatesBtn) checkUpdatesBtn.disabled = false;
    chrome.runtime.onMessage.removeListener(onScrapeProgress);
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
    on(checkUpdatesBtn, "click", () => {
      void handleCheckUpdatesClick();
    });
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

    // Contract: drain pending pulls on popup open (fire-and-forget; SW also polls every 1m).
    void chrome.runtime.sendMessage({ type: "FANFIC_DRAIN_PENDING_PULLS" }).catch(() => undefined);

    const tab = await getActiveTab();
    const detected = detectWorkPage(tab.url);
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
      const metaRes = await sendToContent<ContentResponse>(tab.id!, {
        type: "GET_WORK_SNAPSHOT",
        includeChapterHtml: false,
      });
      if (!metaRes.ok || !("snapshot" in metaRes) || !metaRes.snapshot) {
        throw new Error(!metaRes.ok ? metaRes.error : "Failed to read work");
      }
      snapshot = metaRes.snapshot;
      renderPreview(snapshot);
    }

    if (statusEl) statusEl.textContent = "Loading destination…";
    await resolveDestination();
    const warnings =
      pageKind === "series" ? seriesSnapshot?.scrapeWarnings : snapshot?.scrapeWarnings;
    if (statusEl) {
      statusEl.textContent = warnings?.length
        ? "Ready — review scrape warnings before sending."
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
