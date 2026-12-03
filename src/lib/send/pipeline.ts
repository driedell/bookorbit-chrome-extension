import { BookOrbitClient } from "../bookorbit/client";
import { mapWorkToMetadata } from "../bookorbit/metadata";
import { ensureHostPermission, loadSettings, saveSettings } from "../bookorbit/settings";
import { buildEpub } from "../epub/builder";
import type { WorkSnapshot } from "../sites/types";

export type ProgressFn = (stage: string, detail?: string, percent?: number) => void;

export interface SendOptions {
  libraryId: number;
  folderId?: number | null;
  work: WorkSnapshot;
  onProgress?: ProgressFn;
}

export interface SendSuccess {
  bookId: number;
  filename: string;
  metadataWarnings: string[];
}

export async function sendWorkToBookOrbit(options: SendOptions): Promise<SendSuccess> {
  const { libraryId, folderId, work, onProgress } = options;
  const settings = await loadSettings();
  if (!settings.apiKey.trim()) {
    throw new Error("No API key configured. Open Options and paste a BookOrbit write API key.");
  }

  onProgress?.("permissions", "Checking host access…");
  await ensureHostPermission(settings.baseUrl);

  const client = new BookOrbitClient(settings.baseUrl, settings.apiKey.trim());

  onProgress?.("auth", "Validating API key…", 5);
  const { missing } = await client.validateKey();
  if (missing.length) {
    throw new Error(
      `API key is missing required permissions: ${missing.join(", ")}. ` +
        `Create a write key with library_upload and library_edit_metadata.`,
    );
  }

  const chaptersReady = work.chapters.every((c) => Boolean(c.html?.trim()));
  if (!chaptersReady) {
    throw new Error("Chapter HTML is missing. Re-open the popup on the AO3 work page and try again.");
  }

  onProgress?.("epub", "Building EPUB…", 40);
  const epub = await buildEpub(work);

  onProgress?.("upload", "Uploading to BookOrbit…", 60);
  const upload = await client.uploadToLibrary(
    libraryId,
    epub.blob,
    epub.filename,
    folderId,
    (detail) => onProgress?.("upload", detail, 70),
  );

  onProgress?.("metadata", "Applying metadata…", 85);
  const fields = await client.listActiveCustomMetadataFields().catch(() => []);
  const mapped = mapWorkToMetadata(work, libraryId, fields);
  await client.patchMetadata(upload.bookId, mapped.dto);

  await saveSettings({ lastLibraryId: libraryId, lastFolderId: folderId ?? null });

  onProgress?.("done", `Book ${upload.bookId} created`, 100);
  return {
    bookId: upload.bookId,
    filename: epub.filename,
    metadataWarnings: mapped.warnings,
  };
}
