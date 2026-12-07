import { BookOrbitClient } from "../lib/bookorbit/client";
import { ensureFanficCustomFields } from "../lib/bookorbit/fanfic-fields";
import type { UploadCapabilitiesLibrary } from "../lib/bookorbit/types";
import {
  DEFAULT_BASE_URL,
  ensureHostPermission,
  loadSettings,
  normalizeBaseUrl,
  saveSettings,
} from "../lib/bookorbit/settings";

const baseUrlInput = document.getElementById("baseUrl") as HTMLInputElement;
const apiKeyInput = document.getElementById("apiKey") as HTMLInputElement;
const libraryEl = document.getElementById("library") as HTMLSelectElement;
const form = document.getElementById("form") as HTMLFormElement;
const testBtn = document.getElementById("test") as HTMLButtonElement;
const ensureBtn = document.getElementById("ensureFields") as HTMLButtonElement;
const defaultWatchEl = document.getElementById("defaultWatch") as HTMLInputElement;
const defaultAutoPullEl = document.getElementById("defaultAutoPull") as HTMLInputElement;
const messageEl = document.getElementById("message")!;

let libraries: UploadCapabilitiesLibrary[] = [];

function syncAutoPullEnabled() {
  const watchOn = defaultWatchEl.checked;
  defaultAutoPullEl.disabled = !watchOn;
  if (!watchOn) defaultAutoPullEl.checked = false;
}

function setSendDefaultsUi(watch: boolean, autoPull: boolean) {
  defaultWatchEl.checked = watch;
  defaultAutoPullEl.checked = watch && autoPull;
  syncAutoPullEnabled();
}

function setMessage(text: string, kind: "ok" | "err" | "") {
  messageEl.textContent = text;
  messageEl.classList.remove("ok", "err");
  if (kind) messageEl.classList.add(kind);
}

function renderLibraries(preferredLibraryId?: number) {
  libraryEl.innerHTML = "";
  if (!libraries.length) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "No writable EPUB libraries for this key";
    libraryEl.appendChild(opt);
    libraryEl.disabled = true;
    ensureBtn.disabled = true;
    return;
  }
  for (const lib of libraries) {
    const opt = document.createElement("option");
    opt.value = String(lib.id);
    opt.textContent = lib.name;
    libraryEl.appendChild(opt);
  }
  libraryEl.disabled = false;
  if (preferredLibraryId && libraries.some((l) => l.id === preferredLibraryId)) {
    libraryEl.value = String(preferredLibraryId);
  }
  ensureBtn.disabled = !libraryEl.value;
}

async function loadLibrariesIntoUi(client: BookOrbitClient, preferredLibraryId?: number) {
  const caps = await client.getUploadCapabilities();
  libraries = caps.libraries.filter(
    (l) => !l.allowedFormats.length || l.allowedFormats.map((f) => f.toLowerCase()).includes("epub"),
  );
  renderLibraries(preferredLibraryId);
}

async function init() {
  const settings = await loadSettings();
  baseUrlInput.value = settings.baseUrl || DEFAULT_BASE_URL;
  apiKeyInput.value = settings.apiKey;
  setSendDefaultsUi(settings.defaultWatchForUpdates, settings.defaultAutoPullUpdates);
  if (settings.apiKey.trim()) {
    try {
      await ensureHostPermission(settings.baseUrl);
      const client = new BookOrbitClient(settings.baseUrl, settings.apiKey.trim());
      await loadLibrariesIntoUi(client, settings.lastLibraryId);
    } catch {
      // leave selects disabled until Test/Save
    }
  }
}

libraryEl.addEventListener("change", () => {
  ensureBtn.disabled = !libraryEl.value;
});

form.addEventListener("submit", (e) => {
  e.preventDefault();
  void (async () => {
    try {
      const baseUrl = normalizeBaseUrl(baseUrlInput.value || DEFAULT_BASE_URL);
      await ensureHostPermission(baseUrl);
      const apiKey = apiKeyInput.value.trim();
      const libraryId = libraryEl.value ? Number(libraryEl.value) : undefined;
      syncAutoPullEnabled();
      await saveSettings({
        baseUrl,
        apiKey,
        lastLibraryId: libraryId,
        defaultWatchForUpdates: defaultWatchEl.checked,
        defaultAutoPullUpdates: defaultWatchEl.checked && defaultAutoPullEl.checked,
      });
      baseUrlInput.value = baseUrl;
      if (apiKey) {
        const client = new BookOrbitClient(baseUrl, apiKey);
        await loadLibrariesIntoUi(client, libraryId);
      }
      setMessage("Saved.", "ok");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err), "err");
    }
  })();
});

defaultWatchEl.addEventListener("change", () => {
  syncAutoPullEnabled();
  void saveSettings({
    defaultWatchForUpdates: defaultWatchEl.checked,
    defaultAutoPullUpdates: defaultWatchEl.checked && defaultAutoPullEl.checked,
  }).catch((err) => {
    setMessage(err instanceof Error ? err.message : String(err), "err");
  });
});

defaultAutoPullEl.addEventListener("change", () => {
  void saveSettings({
    defaultWatchForUpdates: defaultWatchEl.checked,
    defaultAutoPullUpdates: defaultWatchEl.checked && defaultAutoPullEl.checked,
  }).catch((err) => {
    setMessage(err instanceof Error ? err.message : String(err), "err");
  });
});

testBtn.addEventListener("click", () => {
  void (async () => {
    try {
      const baseUrl = normalizeBaseUrl(baseUrlInput.value || DEFAULT_BASE_URL);
      const apiKey = apiKeyInput.value.trim();
      if (!apiKey) {
        setMessage("Paste an API key first.", "err");
        return;
      }
      await ensureHostPermission(baseUrl);
      const client = new BookOrbitClient(baseUrl, apiKey);
      const { me, missing, hasDelete, hasManageLibraries } = await client.validateKey();
      if (missing.length) {
        setMessage(
          `Connected as ${me.username}, but missing: ${missing.join(", ")}. Enable Upload books and Edit metadata.`,
          "err",
        );
        return;
      }
      await loadLibrariesIntoUi(client, Number(libraryEl.value) || undefined);
      const extras = [
        hasDelete ? "Delete books" : "no Delete books (overwrite disabled)",
        hasManageLibraries ? "Manage libraries" : "no Manage libraries (manual field setup)",
      ].join("; ");
      setMessage(`OK — ${me.username}. ${extras}.`, "ok");
      await saveSettings({
        baseUrl,
        apiKey,
        lastLibraryId: libraryEl.value ? Number(libraryEl.value) : undefined,
      });
      baseUrlInput.value = baseUrl;
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err), "err");
    }
  })();
});

ensureBtn.addEventListener("click", () => {
  void (async () => {
    try {
      const baseUrl = normalizeBaseUrl(baseUrlInput.value || DEFAULT_BASE_URL);
      const apiKey = apiKeyInput.value.trim();
      const libraryId = Number(libraryEl.value);
      if (!apiKey || !libraryId) {
        setMessage("Save a working API key and choose a library first.", "err");
        return;
      }
      await ensureHostPermission(baseUrl);
      const client = new BookOrbitClient(baseUrl, apiKey);
      const { me, missing } = await client.validateKey();
      if (missing.length) {
        setMessage(`Missing permissions: ${missing.join(", ")}`, "err");
        return;
      }
      const result = await ensureFanficCustomFields(client, libraryId, me.permissions, me.isSuperuser);
      const parts = [
        result.created.length ? `Created: ${result.created.join(", ")}` : "",
        result.enabled.length ? `Enabled: ${result.enabled.join(", ")}` : "",
        !result.created.length && !result.enabled.length && !result.warnings.length
          ? "All fanfic fields already present on this library."
          : "",
        ...result.warnings,
      ].filter(Boolean);
      setMessage(parts.join(" "), result.warnings.length ? "err" : "ok");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err), "err");
    }
  })();
});

void init();
