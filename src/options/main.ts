import { BookOrbitClient } from "../lib/bookorbit/client";
import {
  DEFAULT_BASE_URL,
  ensureHostPermission,
  loadSettings,
  normalizeBaseUrl,
  saveSettings,
} from "../lib/bookorbit/settings";

const baseUrlInput = document.getElementById("baseUrl") as HTMLInputElement;
const apiKeyInput = document.getElementById("apiKey") as HTMLInputElement;
const form = document.getElementById("form") as HTMLFormElement;
const testBtn = document.getElementById("test") as HTMLButtonElement;
const messageEl = document.getElementById("message")!;

function setMessage(text: string, kind: "ok" | "err" | "") {
  messageEl.textContent = text;
  messageEl.classList.remove("ok", "err");
  if (kind) messageEl.classList.add(kind);
}

async function init() {
  const settings = await loadSettings();
  baseUrlInput.value = settings.baseUrl || DEFAULT_BASE_URL;
  apiKeyInput.value = settings.apiKey;
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  void (async () => {
    try {
      const baseUrl = normalizeBaseUrl(baseUrlInput.value || DEFAULT_BASE_URL);
      await ensureHostPermission(baseUrl);
      await saveSettings({
        baseUrl,
        apiKey: apiKeyInput.value.trim(),
      });
      baseUrlInput.value = baseUrl;
      setMessage("Saved.", "ok");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err), "err");
    }
  })();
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
      const { me, missing } = await client.validateKey();
      if (missing.length) {
        setMessage(
          `Connected as ${me.username}, but missing permissions: ${missing.join(", ")}.`,
          "err",
        );
        return;
      }
      const method = me.authenticationMethod || "unknown";
      setMessage(
        `OK — ${me.username} (${method}). Permissions include library_upload and library_edit_metadata.`,
        "ok",
      );
      await saveSettings({ baseUrl, apiKey });
      baseUrlInput.value = baseUrl;
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err), "err");
    }
  })();
});

void init();
