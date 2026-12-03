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

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Popup UI missing #${id}. Rebuild/reload the extension.`);
  return el as T;
}

const statusEl = requireEl<HTMLElement>("status");
const previewEl = requireEl<HTMLElement>("preview");
const sourceEl = requireEl<HTMLElement>("work-source");
const titleEl = requireEl<HTMLElement>("work-title");
const authorsEl = requireEl<HTMLElement>("work-authors");
const metaEl = requireEl<HTMLElement>("work-meta");
const summaryEl = requireEl<HTMLElement>("work-summary");
const scrapeWarningsEl = requireEl<HTMLElement>("scrape-warnings");
const destinationEl = requireEl<HTMLElement>("destination");
const destinationText = requireEl<HTMLElement>("destination-text");
const folderEl = requireEl<HTMLSelectElement>("folder");
const sendBtn = requireEl<HTMLButtonElement>("send");
const progressEl = requireEl<HTMLElement>("progress");
const barFill = requireEl<HTMLElement>("bar-fill");
const progressText = requireEl<HTMLElement>("progress-text");
const successEl = requireEl<HTMLElement>("success");
const bookIdEl = requireEl<HTMLElement>("book-id");
const metaWarningsEl = requireEl<HTMLElement>("meta-warnings");
const errorEl = requireEl<HTMLElement>("error");
const errorText = requireEl<HTMLElement>("error-text");
const openOptions = requireEl<HTMLAnchorElement>("open-options");
const openOptionsDest = document.getElementById("open-options-dest");

let snapshot: WorkSnapshot | null = null;
let seriesSnapshot: SeriesSnapshot | null = null;
let pageKind: "work" | "series" = "work";
let siteLabel = "supported site";
let libraryId: number | null = null;

function show(el: Element) {
  el.classList.remove("hidden");
}
function hide(el: Element) {
  el.classList.add("hidden");
}

function setError(message: string) {
  errorText.textContent = message;
  show(errorEl);
  hide(successEl);
}

function clearError() {
  hide(errorEl);
  errorText.textContent = "";
}

function openOptionsPage(e: Event) {
  e.preventDefault();
  void chrome.runtime.openOptionsPage();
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
  sourceEl.textContent = siteLabel;
  titleEl.textContent = work.title;
  authorsEl.textContent = work.authors.join(", ");
  const bits = [
    `${work.chapters.length} chapter${work.chapters.length === 1 ? "" : "s"}`,
    work.rating,
    work.complete === true ? "Complete" : work.complete === false ? "WIP" : undefined,
    work.wordCount ? `${work.wordCount.toLocaleString()} words` : undefined,
  ].filter(Boolean);
  metaEl.textContent = bits.join(" · ");
  summaryEl.textContent = work.summary || "No summary.";
  if (work.scrapeWarnings?.length) {
    scrapeWarningsEl.textContent = work.scrapeWarnings.join(" ");
    show(scrapeWarningsEl);
  } else {
    scrapeWarningsEl.textContent = "";
    hide(scrapeWarningsEl);
  }
  show(previewEl);
}

function renderSeriesPreview(series: SeriesSnapshot) {
  sourceEl.textContent = siteLabel;
  titleEl.textContent = series.seriesName;
  const authorSet = new Set<string>();
  for (const w of series.works) for (const a of w.authors) authorSet.add(a);
  authorsEl.textContent = [...authorSet].join(", ") || "Various";
  metaEl.textContent = `${series.works.length} work${series.works.length === 1 ? "" : "s"} in series`;
  const workLines = series.works
    .map((w) => `${w.seriesIndex}. ${w.title}`)
    .slice(0, 8)
    .join(" · ");
  const more = series.works.length > 8 ? ` · +${series.works.length - 8} more` : "";
  summaryEl.textContent =
    (series.summary ? series.summary + "\n\n" : "") + workLines + more || "No summary.";
  if (series.scrapeWarnings?.length) {
    scrapeWarningsEl.textContent = series.scrapeWarnings.join(" ");
    show(scrapeWarningsEl);
  } else {
    scrapeWarningsEl.textContent = "";
    hide(scrapeWarningsEl);
  }
  show(previewEl);
  sendBtn.textContent = `Send ${series.works.length} works to BookOrbit`;
}

function selectedFolderId(): number | null {
  return folderEl.value ? Number(folderEl.value) : null;
}

function renderFolderOptions(lib: UploadCapabilitiesLibrary, preferredFolderId?: number | null) {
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
  destinationText.textContent = lib.name;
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
}

async function init() {
  try {
    openOptions.addEventListener("click", openOptionsPage);
    openOptionsDest?.addEventListener("click", openOptionsPage);
    folderEl.addEventListener("change", () => {
      void persistSelectedFolder();
    });

    const tab = await getActiveTab();
    const detected = detectWorkPage(tab.url);
    if (!detected) {
      statusEl.textContent =
        "Open an AO3 work/series, FanFiction.net, or Wattpad story page to send.";
      return;
    }
    siteLabel = detected.label;
    pageKind = detected.kind;

    if (pageKind === "series") {
      statusEl.textContent = `Reading ${siteLabel}…`;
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
      statusEl.textContent = `Reading ${siteLabel} metadata…`;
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

    statusEl.textContent = "Loading destination…";
    await resolveDestination();
    const warnings =
      pageKind === "series" ? seriesSnapshot?.scrapeWarnings : snapshot?.scrapeWarnings;
    statusEl.textContent = warnings?.length
      ? "Ready — review scrape warnings before sending."
      : pageKind === "series"
        ? `Ready to send ${seriesSnapshot?.works.length ?? 0} series works.`
        : "Ready to send.";
    sendBtn.disabled = false;
  } catch (err) {
    statusEl.textContent = "Setup needed.";
    setError(err instanceof Error ? err.message : String(err));
  }
}

sendBtn.addEventListener("click", () => {
  void (async () => {
    clearError();
    hide(successEl);
    if (pageKind === "series" ? !seriesSnapshot : !snapshot) return;
    if (libraryId == null) {
      setError("Choose a default library in Options before sending.");
      return;
    }

    sendBtn.disabled = true;
    show(progressEl);
    barFill.style.width = "0%";
    progressText.textContent =
      pageKind === "series" ? "Fetching series works…" : "Fetching chapters…";

    const onScrapeProgress = (message: ExtensionMessage) => {
      if (message.type !== "SEND_PROGRESS" || message.stage !== "chapters") return;
      progressText.textContent = message.detail || "Fetching…";
      if (typeof message.percent === "number") {
        barFill.style.width = `${Math.round(Math.min(100, Math.max(0, message.percent)) * 0.5)}%`;
      }
    };
    chrome.runtime.onMessage.addListener(onScrapeProgress);

    try {
      const tab = await getActiveTab();
      const destLibraryId = libraryId;
      const destFolderId = selectedFolderId();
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
        bookIdEl.textContent = bookIds.join(", ");
        metaWarningsEl.textContent = notes.filter(Boolean).join(" ") || "";
        show(successEl);
        statusEl.textContent = anyMetaFail
          ? `Sent ${bookIds.length} works; some metadata incomplete.`
          : anyOverwrite
            ? `Sent ${bookIds.length} series works (some updated).`
            : `Sent ${bookIds.length} series works.`;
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
          onProgress: (stage, detail, percent) => {
            progressText.textContent = detail || stage;
            if (typeof percent === "number") {
              barFill.style.width = `${Math.round(50 + Math.min(100, Math.max(0, percent)) * 0.5)}%`;
            }
          },
        });

        barFill.style.width = "100%";
        hide(progressEl);
        bookIdEl.textContent = String(result.bookId);
        const notes = [
          result.overwritten ? "Updated existing book (matched Link URL)." : "",
          result.metadataFailed ? "EPUB uploaded, but metadata update failed — see details below." : "",
          ...(snapshot.scrapeWarnings || []),
          ...result.metadataWarnings,
        ].filter(Boolean);
        metaWarningsEl.textContent = notes.join(" ") || "";
        show(successEl);
        statusEl.textContent = result.metadataFailed
          ? "Uploaded; metadata incomplete."
          : result.overwritten
            ? "Updated existing book."
            : "Done.";
      }
    } catch (err) {
      hide(progressEl);
      setError(err instanceof Error ? err.message : String(err));
      statusEl.textContent = "Send failed.";
      sendBtn.disabled = false;
    } finally {
      chrome.runtime.onMessage.removeListener(onScrapeProgress);
    }
  })();
});

void init();
