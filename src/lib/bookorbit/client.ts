import type {
  FanficCheckResultBody,
  FanficPendingPull,
  FanficPullCompleteBody,
  FanficWatch,
} from "../update/types";
import type {
  AuthMeResponse,
  BookDetail,
  BooksPage,
  CreateCustomMetadataFieldDto,
  CreateUploadSessionRequest,
  CustomMetadataFieldDefinition,
  CustomMetadataFieldSummary,
  UpdateBookMetadataDto,
  UpdateCustomMetadataFieldDto,
  UploadCapabilitiesResponse,
  UploadResult,
  UploadSessionResponse,
  UploadTarget,
} from "./types";
import {
  OPTIONAL_MANAGE_LIBRARIES_PERMISSION,
  REQUIRED_DELETE_PERMISSION,
  REQUIRED_METADATA_PERMISSION,
  REQUIRED_UPLOAD_PERMISSION,
  UPLOAD_CHUNK_FALLBACK_BYTES,
} from "./types";

export class BookOrbitApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "BookOrbitApiError";
  }
}

export class BookOrbitClient {
  constructor(
    readonly baseUrl: string,
    readonly apiKey: string,
  ) {}

  private apiRoot(): string {
    return `${this.baseUrl.replace(/\/+$/, "")}/api/v1`;
  }

  private headers(extra?: HeadersInit): Headers {
    const headers = new Headers(extra);
    headers.set("Authorization", `Bearer ${this.apiKey}`);
    headers.set("Accept", "application/json");
    return headers;
  }

  private async parseJson<T>(res: Response): Promise<T> {
    const text = await res.text();
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new BookOrbitApiError(`Invalid JSON from BookOrbit (${res.status})`, res.status, text);
    }
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`${this.apiRoot()}${path}`, {
      ...init,
      headers: this.headers(init.headers),
    });
    if (!res.ok) {
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        body = await res.text().catch(() => undefined);
      }
      const message =
        typeof body === "object" && body && "message" in body
          ? String((body as { message: unknown }).message)
          : `BookOrbit request failed (${res.status})`;
      throw new BookOrbitApiError(message, res.status, body);
    }
    if (res.status === 204) return undefined as T;
    return this.parseJson<T>(res);
  }

  async getMe(): Promise<AuthMeResponse> {
    return this.request<AuthMeResponse>("/auth/me");
  }

  async validateKey(): Promise<{
    me: AuthMeResponse;
    missing: string[];
    hasDelete: boolean;
    hasManageLibraries: boolean;
  }> {
    const me = await this.getMe();
    const perms = new Set(me.permissions ?? []);
    const hasAll = perms.has("*") || Boolean(me.isSuperuser);
    const missing: string[] = [];
    if (!hasAll && !perms.has(REQUIRED_UPLOAD_PERMISSION)) missing.push(REQUIRED_UPLOAD_PERMISSION);
    if (!hasAll && !perms.has(REQUIRED_METADATA_PERMISSION)) missing.push(REQUIRED_METADATA_PERMISSION);
    const hasDelete = hasAll || perms.has(REQUIRED_DELETE_PERMISSION);
    const hasManageLibraries = hasAll || perms.has(OPTIONAL_MANAGE_LIBRARIES_PERMISSION);
    return { me, missing, hasDelete, hasManageLibraries };
  }

  async getUploadCapabilities(): Promise<UploadCapabilitiesResponse> {
    return this.request<UploadCapabilitiesResponse>("/uploads/capabilities");
  }

  async listActiveCustomMetadataFields(): Promise<CustomMetadataFieldSummary[]> {
    return this.request<CustomMetadataFieldSummary[]>("/custom-metadata/fields/active");
  }

  async createCustomMetadataField(
    dto: CreateCustomMetadataFieldDto,
  ): Promise<CustomMetadataFieldDefinition> {
    return this.request<CustomMetadataFieldDefinition>("/custom-metadata/fields", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dto),
    });
  }

  async updateCustomMetadataField(
    fieldId: number,
    dto: UpdateCustomMetadataFieldDto,
  ): Promise<CustomMetadataFieldDefinition> {
    return this.request<CustomMetadataFieldDefinition>(`/custom-metadata/fields/${fieldId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dto),
    });
  }

  private async queryLibrary(
    libraryId: number,
    filter: unknown,
    size = 10,
  ): Promise<BooksPage> {
    return this.request<BooksPage>(`/libraries/${libraryId}/books`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filter,
        sort: [{ field: "title", dir: "asc" }],
        pagination: { page: 0, size },
      }),
    });
  }

  /**
   * Find books in a library whose custom field matches a URL exactly.
   * Uses POST /libraries/:id/books (KeyReadSafe — works with API keys).
   */
  async findBooksByCustomUrl(
    libraryId: number,
    fieldId: number,
    url: string,
  ): Promise<BooksPage> {
    return this.queryLibrary(libraryId, {
      type: "group",
      join: "AND",
      rules: [
        {
          type: "rule",
          field: `custom:${fieldId}`,
          operator: "eq",
          value: url,
        },
      ],
    });
  }

  async findBooksByTitle(libraryId: number, title: string): Promise<BooksPage> {
    return this.queryLibrary(libraryId, {
      type: "group",
      join: "AND",
      rules: [
        {
          type: "rule",
          field: "title",
          operator: "eq",
          value: title,
        },
      ],
    });
  }

  async getBookDetail(bookId: number): Promise<BookDetail> {
    return this.request<BookDetail>(`/books/${bookId}`);
  }

  async deleteBookFile(fileId: number): Promise<void> {
    await this.request(`/books/files/${fileId}`, { method: "DELETE" });
  }

  async deleteBooks(bookIds: number[]): Promise<unknown> {
    return this.request(`/books`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bookIds }),
    });
  }

  async uploadToLibrary(
    libraryId: number,
    file: Blob,
    filename: string,
    folderId?: number | null,
    onProgress?: (detail: string) => void,
  ): Promise<UploadResult> {
    const capabilities = await this.getUploadCapabilities();
    const chunkSize = capabilities.chunkSizeBytes || UPLOAD_CHUNK_FALLBACK_BYTES;
    const maxDirect = Math.min(chunkSize, capabilities.maxFileSizeBytes || Number.POSITIVE_INFINITY);
    const target: UploadTarget = {
      kind: "library",
      libraryId,
      ...(folderId != null ? { folderId } : {}),
    };

    if (file.size <= maxDirect) {
      onProgress?.("Uploading EPUB…");
      return this.multipartLibraryUpload(libraryId, file, filename, folderId);
    }

    onProgress?.("Starting chunked upload…");
    return this.chunkedUpload(target, file, filename, chunkSize, onProgress);
  }

  /**
   * Replace content on an existing book_per_folder book: delete prior EPUB/KEPUB files,
   * then attach the new file. Requires library_delete_books + library_upload.
   */
  async replaceBookEpub(
    bookId: number,
    file: Blob,
    filename: string,
    onProgress?: (detail: string) => void,
  ): Promise<UploadResult> {
    const detail = await this.getBookDetail(bookId);
    const epubFiles = (detail.files || []).filter((f) => {
      const fmt = (f.format || "").toLowerCase();
      return fmt === "epub" || fmt === "kepub";
    });

    for (const f of epubFiles) {
      onProgress?.(`Removing previous file ${f.filename || f.id}…`);
      try {
        await this.deleteBookFile(f.id);
      } catch (err) {
        if (err instanceof BookOrbitApiError && err.status === 403) {
          throw new BookOrbitApiError(
            `Cannot overwrite existing book: API key needs ${REQUIRED_DELETE_PERMISSION} to replace the EPUB file.`,
            403,
            err.body,
          );
        }
        throw err;
      }
    }

    const capabilities = await this.getUploadCapabilities();
    const chunkSize = capabilities.chunkSizeBytes || UPLOAD_CHUNK_FALLBACK_BYTES;
    const maxDirect = Math.min(chunkSize, capabilities.maxFileSizeBytes || Number.POSITIVE_INFINITY);

    if (file.size <= maxDirect) {
      onProgress?.("Uploading replacement EPUB…");
      await this.multipartAddFile(bookId, file, filename);
    } else {
      onProgress?.("Starting chunked replacement upload…");
      await this.chunkedUpload({ kind: "existing_book", bookId }, file, filename, chunkSize, onProgress);
    }

    return {
      bookId,
      filename,
      format: "epub",
      sizeBytes: file.size,
    };
  }

  private async multipartLibraryUpload(
    libraryId: number,
    file: Blob,
    filename: string,
    folderId?: number | null,
  ): Promise<UploadResult> {
    const form = new FormData();
    form.append("file", file, filename);
    const qs = folderId != null ? `?folderId=${encodeURIComponent(String(folderId))}` : "";
    const res = await fetch(`${this.apiRoot()}/libraries/${libraryId}/upload${qs}`, {
      method: "POST",
      headers: this.headers(),
      body: form,
    });
    if (!res.ok) {
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        body = undefined;
      }
      throw new BookOrbitApiError(`Upload failed (${res.status})`, res.status, body);
    }
    return this.parseJson<UploadResult>(res);
  }

  private async multipartAddFile(bookId: number, file: Blob, filename: string): Promise<void> {
    const form = new FormData();
    form.append("file", file, filename);
    const res = await fetch(`${this.apiRoot()}/books/${bookId}/files`, {
      method: "POST",
      headers: this.headers(),
      body: form,
    });
    if (!res.ok) {
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        body = undefined;
      }
      throw new BookOrbitApiError(`Add file failed (${res.status})`, res.status, body);
    }
  }

  private async chunkedUpload(
    target: UploadTarget,
    file: Blob,
    filename: string,
    chunkSize: number,
    onProgress?: (detail: string) => void,
  ): Promise<UploadResult> {
    const idempotencyKey =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `bo-${Date.now()}-${Math.random().toString(16).slice(2)}`;

    const body: CreateUploadSessionRequest = {
      filename,
      sizeBytes: file.size,
      idempotencyKey,
      target,
      contentType: "application/epub+zip",
    };

    const session = await this.request<UploadSessionResponse>("/uploads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    let offset = 0;
    let index = 0;
    while (offset < file.size) {
      const end = Math.min(offset + chunkSize, file.size);
      const chunk = file.slice(offset, end);
      onProgress?.(`Uploading chunk ${index + 1} (${end}/${file.size} bytes)…`);
      const res = await fetch(`${this.apiRoot()}/uploads/${session.id}/chunks`, {
        method: "POST",
        headers: this.headers({
          "Content-Type": "application/octet-stream",
          "Upload-Offset": String(offset),
        }),
        body: chunk,
      });
      if (!res.ok) {
        throw new BookOrbitApiError(`Chunk upload failed (${res.status})`, res.status);
      }
      offset = end;
      index += 1;
    }

    onProgress?.("Finalizing upload…");
    const completed = await this.request<UploadSessionResponse>(`/uploads/${session.id}/complete`, {
      method: "POST",
    });
    const bookId =
      completed.bookId ?? (target.kind === "existing_book" ? target.bookId : null);
    if (!bookId) {
      throw new BookOrbitApiError(
        completed.errorMessage || "Upload completed without a bookId",
        500,
        completed,
      );
    }
    return {
      bookId,
      filename,
      format: "epub",
      sizeBytes: file.size,
    };
  }

  async patchMetadata(bookId: number, metadata: UpdateBookMetadataDto): Promise<unknown> {
    return this.request(`/books/${bookId}/metadata`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(metadata),
    });
  }

  /**
   * List watched fanfic books for light update checks.
   * Returns [] when BookOrbit has not shipped the endpoint yet (404/501).
   */
  async listFanficWatches(): Promise<{ items: FanficWatch[]; available: boolean }> {
    try {
      const page = await this.request<{ items: FanficWatch[] }>("/fanfic/watches");
      return { items: page?.items ?? [], available: true };
    } catch (err) {
      if (err instanceof BookOrbitApiError && (err.status === 404 || err.status === 501)) {
        return { items: [], available: false };
      }
      throw err;
    }
  }

  async reportFanficCheckResult(bookId: number, body: FanficCheckResultBody): Promise<void> {
    try {
      await this.request(`/fanfic/watches/${bookId}/check-result`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (err) {
      if (err instanceof BookOrbitApiError && (err.status === 404 || err.status === 501)) {
        return;
      }
      throw err;
    }
  }

  async listFanficPendingPulls(): Promise<{ items: FanficPendingPull[]; available: boolean }> {
    try {
      const page = await this.request<{ items: FanficPendingPull[] }>("/fanfic/watches/pending-pulls");
      return { items: page?.items ?? [], available: true };
    } catch (err) {
      if (err instanceof BookOrbitApiError && (err.status === 404 || err.status === 501)) {
        return { items: [], available: false };
      }
      throw err;
    }
  }

  async reportFanficPullComplete(bookId: number, body: FanficPullCompleteBody): Promise<void> {
    try {
      await this.request(`/fanfic/watches/${bookId}/pull-complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (err) {
      if (err instanceof BookOrbitApiError && (err.status === 404 || err.status === 501)) {
        return;
      }
      throw err;
    }
  }

  async reportFanficPullFailed(bookId: number, error: string): Promise<void> {
    try {
      await this.request(`/fanfic/watches/${bookId}/pull-failed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ error, at: new Date().toISOString() }),
      });
    } catch (err) {
      if (err instanceof BookOrbitApiError && (err.status === 404 || err.status === 501)) {
        return;
      }
      // Non-fatal — Pull already failed.
      console.warn("[Send to BookOrbit] pull-failed report error", err);
    }
  }

  /**
   * In-place EPUB byte replace (same book_files.id). Preferred for Pull.
   * Throws BookOrbitApiError 404/501 until BookOrbit ships the endpoint —
   * callers should fall back to {@link replaceBookEpub}.
   *
   * Contract: PUT /books/:bookId/files/:fileId/content (multipart `file`).
   */
  async replaceBookEpubInPlace(
    bookId: number,
    fileId: number,
    file: Blob,
    filename: string,
    onProgress?: (detail: string) => void,
  ): Promise<UploadResult> {
    onProgress?.("Replacing EPUB in place…");
    const form = new FormData();
    form.append("file", file, filename);
    const res = await fetch(`${this.apiRoot()}/books/${bookId}/files/${fileId}/content`, {
      method: "PUT",
      headers: this.headers(),
      body: form,
    });
    if (!res.ok) {
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        body = undefined;
      }
      const message =
        typeof body === "object" && body && "message" in body
          ? String((body as { message: unknown }).message)
          : `In-place replace failed (${res.status})`;
      throw new BookOrbitApiError(message, res.status, body);
    }
    if (res.status === 204) {
      return { bookId, filename, format: "epub", sizeBytes: file.size };
    }
    try {
      const parsed = await this.parseJson<Partial<UploadResult>>(res);
      return {
        bookId: parsed.bookId ?? bookId,
        filename: parsed.filename ?? filename,
        format: parsed.format ?? "epub",
        sizeBytes: parsed.sizeBytes ?? file.size,
      };
    } catch {
      return { bookId, filename, format: "epub", sizeBytes: file.size };
    }
  }
}
