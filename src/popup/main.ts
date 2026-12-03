import { BookOrbitClient } from "../lib/bookorbit/client";
import { ensureHostPermission, loadSettings } from "../lib/bookorbit/settings";
import type { UploadCapabilitiesLibrary } from "../lib/bookorbit/types";
import { sendWorkToBookOrbit } from "../lib/send/pipeline";
import { detectWorkPage } from "../lib/sites/detect";
import type { ContentResponse, ExtensionMessage, WorkSnapshot } from "../lib/sites/types";

const statusEl = document.getElementById("status")!;
const previewEl = document.getElementById("preview")!;
const sourceEl = document.getElementById("work-source")!;
const titleEl = document.getElementById("work-title")!;
const authorsEl = document.getElementById("work-authors")!;
const metaEl = document.getElementById("work-meta")!;
const summaryEl = document.getElementById("work-summary")!;
const scrapeWarningsEl = document.getElementById("scrape-warnings")!;
const targetsEl = document.getElementById("targets")!;
const libraryEl = document.getElementById("library") as HTMLSelectElement;
const folderEl = document.getElementById("folder") as HTMLSelectElement;
const sendBtn = document.getElementById("send") as HTMLButtonElement;
const progressEl = document.getElementById("progress")!;
const barFill = document.getElementById("bar-fill")!;
const progressText = document.getElementById("progress-text")!;
const successEl = document.getElementById("success")!;
const bookIdEl = document.getElementById("book-id")!;
const metaWarningsEl = document.getElementById("meta-warnings")!;
const errorEl = document.getElementById("error")!;
const errorText = document.getElementById("error-text")!;
const openOptions = document.getElementById("open-options")!;

let snapshot: WorkSnapshot | null = null;
let libraries: UploadCapabilitiesLibrary[] = [];
let siteLabel = "supported site";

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

function renderLibraries(settingsLibraryId?: number, settingsFolderId?: number | null) {
  libraryEl.innerHTML = "";
  for (const lib of libraries) {
    const opt = document.createElement("option");
    opt.value = String(lib.id);
    opt.textContent = lib.name;
    libraryEl.appendChild(opt);
  }
  if (settingsLibraryId && libraries.some((l) => l.id === settingsLibraryId)) {
    libraryEl.value = String(settingsLibraryId);
  }
  renderFolders(settingsFolderId);
}

function renderFolders(preferredFolderId?: number | null) {
  const lib = libraries.find((l) => l.id === Number(libraryEl.value));
  folderEl.innerHTML = "";
  const none = document.createElement("option");
  none.value = "";
  none.textContent = lib?.folders.length ? "Default / none" : "No folders";
  folderEl.appendChild(none);
  for (const folder of lib?.folders ?? []) {
    const opt = document.createElement("option");
    opt.value = String(folder.id);
    opt.textContent = folder.name;
    folderEl.appendChild(opt);
  }
  if (preferredFolderId != null && lib?.folders.some((f) => f.id === preferredFolderId)) {
    folderEl.value = String(preferredFolderId);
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

async function loadCapabilities() {
  const settings = await loadSettings();
  if (!settings.apiKey.trim()) {
    throw new Error("Configure your BookOrbit API key in Options first.");
  }
  await ensureHostPermission(settings.baseUrl);
  const client = new BookOrbitClient(settings.baseUrl, settings.apiKey.trim());
  const { missing } = await client.validateKey();
  if (missing.length) {
    throw new Error(`API key missing permissions: ${missing.join(", ")}`);
  }
  const caps = await client.getUploadCapabilities();
  if (!caps.canUploadToLibrary || !caps.libraries.length) {
    throw new Error("No writable libraries available for this API key.");
  }
  libraries = caps.libraries.filter(
    (l) => !l.allowedFormats.length || l.allowedFormats.map((f) => f.toLowerCase()).includes("epub"),
  );
  if (!libraries.length) {
    throw new Error("No libraries allow EPUB uploads.");
  }
  renderLibraries(settings.lastLibraryId, settings.lastFolderId);
  show(targetsEl);
}

async function init() {
  openOptions.addEventListener("click", (e) => {
    e.preventDefault();
    void chrome.runtime.openOptionsPage();
  });
  libraryEl.addEventListener("change", () => renderFolders());

  try {
    const tab = await getActiveTab();
    const detected = detectWorkPage(tab.url);
    if (!detected) {
      statusEl.textContent =
        "Open an AO3, FanFiction.net, or Wattpad work/story page to send.";
      return;
    }
    siteLabel = detected.label;

    statusEl.textContent = `Reading ${siteLabel} metadata…`;
    const metaRes = await sendToContent<ContentResponse>(tab.id!, {
      type: "GET_WORK_SNAPSHOT",
      includeChapterHtml: false,
    });
    if (!metaRes.ok || !("snapshot" in metaRes)) {
      throw new Error(!metaRes.ok ? metaRes.error : "Failed to read work");
    }
    snapshot = metaRes.snapshot;
    renderPreview(snapshot);

    statusEl.textContent = "Loading BookOrbit libraries…";
    await loadCapabilities();
    statusEl.textContent = snapshot.scrapeWarnings?.length
      ? "Ready — review scrape warnings before sending."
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
    if (!snapshot) return;

    sendBtn.disabled = true;
    show(progressEl);
    barFill.style.width = "0%";
    progressText.textContent = "Fetching chapters…";

    const onScrapeProgress = (message: ExtensionMessage) => {
      if (message.type !== "SEND_PROGRESS" || message.stage !== "chapters") return;
      progressText.textContent = message.detail || "Fetching chapters…";
      if (typeof message.percent === "number") {
        // Chapter scrape occupies the first half of the bar; upload/metadata the rest.
        barFill.style.width = `${Math.round(Math.min(100, Math.max(0, message.percent)) * 0.5)}%`;
      }
    };
    chrome.runtime.onMessage.addListener(onScrapeProgress);

    try {
      const tab = await getActiveTab();
      const fullRes = await sendToContent<ContentResponse>(tab.id!, {
        type: "GET_WORK_SNAPSHOT",
        includeChapterHtml: true,
      });
      if (!fullRes.ok || !("snapshot" in fullRes)) {
        throw new Error(!fullRes.ok ? fullRes.error : "Failed to fetch chapters");
      }
      snapshot = fullRes.snapshot;
      renderPreview(snapshot);
      progressText.textContent = "Preparing upload…";
      barFill.style.width = "50%";

      const libraryId = Number(libraryEl.value);
      const folderRaw = folderEl.value;
      const folderId = folderRaw ? Number(folderRaw) : null;

      const result = await sendWorkToBookOrbit({
        libraryId,
        folderId,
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
