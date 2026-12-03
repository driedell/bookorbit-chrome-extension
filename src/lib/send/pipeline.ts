import { BookOrbitApiError, BookOrbitClient } from "../bookorbit/client";
import { LINK_FIELD_LABEL, mapWorkToMetadata } from "../bookorbit/metadata";
import { ensureHostPermission, loadSettings, saveSettings } from "../bookorbit/settings";
import { REQUIRED_DELETE_PERMISSION } from "../bookorbit/types";
import { buildEpub } from "../epub/builder";
import { withCanonicalSourceUrl } from "../sites/canonical-url";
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
  overwritten: boolean;
}

export async function sendWorkToBookOrbit(options: SendOptions): Promise<SendSuccess> {
  const { libraryId, folderId, work: rawWork, onProgress } = options;
  const work = withCanonicalSourceUrl({ ...rawWork });
  const settings = await loadSettings();
  if (!settings.apiKey.trim()) {
    throw new Error("No API key configured. Open Options and paste a BookOrbit write API key.");
  }

  onProgress?.("permissions", "Checking host access…");
  await ensureHostPermission(settings.baseUrl);

  const client = new BookOrbitClient(settings.baseUrl, settings.apiKey.trim());

  onProgress?.("auth", "Validating API key…", 5);
  const { missing, hasDelete } = await client.validateKey();
  if (missing.length) {
    throw new Error(
      `API key is missing required permissions: ${missing.join(", ")}. ` +
        `Create a write key with library_upload and library_edit_metadata.`,
    );
  }

  const chaptersReady = work.chapters.every((c) => Boolean(c.html?.trim()));
  if (!chaptersReady) {
    throw new Error("Chapter HTML is missing. Refresh the work tab and open the popup again.");
  }

  onProgress?.("fields", "Loading custom metadata fields…", 15);
  const fields = await client.listActiveCustomMetadataFields().catch(() => []);
  const mapped = mapWorkToMetadata(work, libraryId, fields);
  const linkFieldId = mapped.linkFieldId;

  let existingBookId: number | null = null;
  if (linkFieldId) {
    onProgress?.("lookup", "Checking for existing book with this Link…", 25);
    try {
      const page = await client.findBooksByCustomUrl(libraryId, linkFieldId, work.sourceUrl);
      existingBookId = page.items[0]?.id ?? null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      mapped.warnings.push(`Could not search for existing Link URL (${msg}). Uploading as new.`);
    }
  } else {
    mapped.warnings.push(
      `No "${LINK_FIELD_LABEL}" field — cannot detect duplicates for overwrite. Uploading as new.`,
    );
  }

  onProgress?.("epub", "Building EPUB…", 40);
  const epub = await buildEpub(work);

  const caps = await client.getUploadCapabilities();
  const lib = caps.libraries.find((l) => l.id === libraryId);
  const organizationMode = lib?.organizationMode ?? "book_per_folder";

  let bookId: number;
  let overwritten = false;

  if (existingBookId != null) {
    if (!hasDelete) {
      throw new Error(
        `A book with this Link already exists (bookId ${existingBookId}). ` +
          `Overwrite needs API key permission ${REQUIRED_DELETE_PERMISSION} to replace the EPUB. ` +
          `Add that permission, or delete the existing book manually.`,
      );
    }

    onProgress?.("upload", "Overwriting existing book…", 60);
    if (organizationMode === "book_per_file") {
      // Cannot attach a second file; delete the book record then create fresh.
      onProgress?.("upload", "Removing previous book (book_per_file)…", 62);
      try {
        await client.deleteBooks([existingBookId]);
      } catch (err) {
        if (err instanceof BookOrbitApiError && err.status === 403) {
          throw new Error(
            `Cannot overwrite: API key needs ${REQUIRED_DELETE_PERMISSION} (book_per_file library).`,
          );
        }
        throw err;
      }
      const upload = await client.uploadToLibrary(
        libraryId,
        epub.blob,
        epub.filename,
        folderId,
        (detail) => onProgress?.("upload", detail, 70),
      );
      bookId = upload.bookId;
      overwritten = true;
      mapped.warnings.push(
        "book_per_file library: previous book was deleted and re-created (reading progress for that bookId was not preserved).",
      );
    } else {
      const replaced = await client.replaceBookEpub(
        existingBookId,
        epub.blob,
        epub.filename,
        (detail) => onProgress?.("upload", detail, 70),
      );
      bookId = replaced.bookId;
      overwritten = true;
    }
  } else {
    onProgress?.("upload", "Uploading to BookOrbit…", 60);
    const upload = await client.uploadToLibrary(
      libraryId,
      epub.blob,
      epub.filename,
      folderId,
      (detail) => onProgress?.("upload", detail, 70),
    );
    bookId = upload.bookId;
  }

  onProgress?.("metadata", "Applying metadata…", 85);
  await client.patchMetadata(bookId, mapped.dto);

  await saveSettings({ lastLibraryId: libraryId, lastFolderId: folderId ?? null });

  onProgress?.("done", overwritten ? `Book ${bookId} overwritten` : `Book ${bookId} created`, 100);
  return {
    bookId,
    filename: epub.filename,
    metadataWarnings: mapped.warnings,
    overwritten,
  };
}
