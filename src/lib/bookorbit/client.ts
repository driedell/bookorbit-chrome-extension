import type {
  FanficDetectClaimBody,
  FanficDetectClaimResult,
  FanficDetectCompleteBody,
  FanficDetectProgressBody,
  FanficPullProgressBody,
  FanficReplaceMeta,
  FanficReplaceResult,
  FanficReportUpdateBody,
  FanficWatch,
  UpsertFanficWatchBody,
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
      throw new BookOrbitApiError(
        `Invalid JSON from BookOrbit (${res.status})`,
        res.status,
        text,
      );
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
    if (!hasAll && !perms.has(REQUIRED_UPLOAD_PERMISSION))
      missing.push(REQUIRED_UPLOAD_PERMISSION);
    if (!hasAll && !perms.has(REQUIRED_METADATA_PERMISSION))
      missing.push(REQUIRED_METADATA_PERMISSION);
    const hasDelete = hasAll || perms.has(REQUIRED_DELETE_PERMISSION);
    const hasManageLibraries =
      hasAll || perms.has(OPTIONAL_MANAGE_LIBRARIES_PERMISSION);
    return { me, missing, hasDelete, hasManageLibraries };
  }

  async getUploadCapabilities(): Promise<UploadCapabilitiesResponse> {
    return this.request<UploadCapabilitiesResponse>("/uploads/capabilities");
  }

  /** Nest Import from Link: scrape + EPUB + create/overwrite + Watch prefs. */
  async importFanficFromLink(
    libraryId: number,
    body: {
      url: string;
      folderId?: number;
      enableWatch?: boolean;
      autoPull?: boolean;
    },
  ): Promise<{
    bookId: number;
    filename: string;
    overwritten: boolean;
    source: string;
    sourceUrl: string;
    warnings: string[];
    fieldsCreated: string[];
  }> {
    return this.request(`/libraries/${libraryId}/fanfic-import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: body.url,
        ...(body.folderId != null ? { folderId: body.folderId } : {}),
        enableWatch: body.enableWatch !== false,
        autoPull: body.autoPull === true,
      }),
    });
  }

  /**
   * Browser-assisted FFN import after Nest Cloudflare block.
   * Posts chapter HTML; Nest builds EPUB (extension does not).
   */
  async importFanficAssisted(
    libraryId: number,
    body: {
      url: string;
      folderId?: number;
      enableWatch?: boolean;
      autoPull?: boolean;
      work: Record<string, unknown>;
    },
  ): Promise<{
    bookId: number;
    filename: string;
    overwritten: boolean;
    source: string;
    sourceUrl: string;
    warnings: string[];
    fieldsCreated: string[];
    assisted?: boolean;
  }> {
    return this.request(`/libraries/${libraryId}/fanfic-import/assisted`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: body.url,
        ...(body.folderId != null ? { folderId: body.folderId } : {}),
        enableWatch: body.enableWatch !== false,
        autoPull: body.autoPull === true,
        work: body.work,
      }),
    });
  }

  async listActiveCustomMetadataFields(): Promise<
    CustomMetadataFieldSummary[]
  > {
    return this.request<CustomMetadataFieldSummary[]>(
      "/custom-metadata/fields/active",
    );
  }

  async createCustomMetadataField(
    dto: CreateCustomMetadataFieldDto,
  ): Promise<CustomMetadataFieldDefinition> {
    return this.request<CustomMetadataFieldDefinition>(
      "/custom-metadata/fields",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(dto),
      },
    );
  }

  async updateCustomMetadataField(
    fieldId: number,
    dto: UpdateCustomMetadataFieldDto,
  ): Promise<CustomMetadataFieldDefinition> {
    return this.request<CustomMetadataFieldDefinition>(
      `/custom-metadata/fields/${fieldId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(dto),
      },
    );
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
    const chunkSize =
      capabilities.chunkSizeBytes || UPLOAD_CHUNK_FALLBACK_BYTES;
    const maxDirect = Math.min(
      chunkSize,
      capabilities.maxFileSizeBytes || Number.POSITIVE_INFINITY,
    );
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
    const chunkSize =
      capabilities.chunkSizeBytes || UPLOAD_CHUNK_FALLBACK_BYTES;
    const maxDirect = Math.min(
      chunkSize,
      capabilities.maxFileSizeBytes || Number.POSITIVE_INFINITY,
    );

    if (file.size <= maxDirect) {
      onProgress?.("Uploading replacement EPUB…");
      await this.multipartAddFile(bookId, file, filename);
    } else {
      onProgress?.("Starting chunked replacement upload…");
      await this.chunkedUpload(
        { kind: "existing_book", bookId },
        file,
        filename,
        chunkSize,
        onProgress,
      );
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
    const qs =
      folderId != null
        ? `?folderId=${encodeURIComponent(String(folderId))}`
        : "";
    const res = await fetch(
      `${this.apiRoot()}/libraries/${libraryId}/upload${qs}`,
      {
        method: "POST",
        headers: this.headers(),
        body: form,
      },
    );
    if (!res.ok) {
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        body = undefined;
      }
      throw new BookOrbitApiError(
        `Upload failed (${res.status})`,
        res.status,
        body,
      );
    }
    return this.parseJson<UploadResult>(res);
  }

  private async multipartAddFile(
    bookId: number,
    file: Blob,
    filename: string,
  ): Promise<void> {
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
      throw new BookOrbitApiError(
        `Add file failed (${res.status})`,
        res.status,
        body,
      );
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
      const res = await fetch(
        `${this.apiRoot()}/uploads/${session.id}/chunks`,
        {
          method: "POST",
          headers: this.headers({
            "Content-Type": "application/octet-stream",
            "Upload-Offset": String(offset),
          }),
          body: chunk,
        },
      );
      if (!res.ok) {
        throw new BookOrbitApiError(
          `Chunk upload failed (${res.status})`,
          res.status,
        );
      }
      offset = end;
      index += 1;
    }

    onProgress?.("Finalizing upload…");
    const completed = await this.request<UploadSessionResponse>(
      `/uploads/${session.id}/complete`,
      {
        method: "POST",
      },
    );
    const bookId =
      completed.bookId ??
      (target.kind === "existing_book" ? target.bookId : null);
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

  async patchMetadata(
    bookId: number,
    metadata: UpdateBookMetadataDto,
  ): Promise<unknown> {
    return this.request(`/books/${bookId}/metadata`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(metadata),
    });
  }

  /**
   * List fanfic watches. Use `enabled: true` for Scan / scheduled light-meta;
   * optional `libraryId` scopes to the library Scan FanFics was clicked in.
   * `pendingPull: true` remains for legacy Pull drain (hybrid tip does not drain).
   * Returns [] when BookOrbit has not shipped the endpoint yet (404/501).
   */
  async listFanficWatches(opts?: {
    enabled?: boolean;
    updateAvailable?: boolean;
    pendingPull?: boolean;
    libraryId?: number;
  }): Promise<{ items: FanficWatch[]; available: boolean }> {
    const qs = new URLSearchParams();
    if (opts?.enabled != null) qs.set("enabled", String(opts.enabled));
    if (opts?.updateAvailable != null)
      qs.set("updateAvailable", String(opts.updateAvailable));
    if (opts?.pendingPull != null)
      qs.set("pendingPull", String(opts.pendingPull));
    if (opts?.libraryId != null && Number.isFinite(opts.libraryId)) {
      qs.set("libraryId", String(opts.libraryId));
    }
    const query = qs.toString() ? `?${qs.toString()}` : "";
    try {
      const page = await this.request<{ items: FanficWatch[] }>(
        `/fanfic-watches${query}`,
      );
      return { items: page?.items ?? [], available: true };
    } catch (err) {
      if (
        err instanceof BookOrbitApiError &&
        (err.status === 404 || err.status === 501)
      ) {
        return { items: [], available: false };
      }
      throw err;
    }
  }

  /**
   * POST /fanfic-detect/claim — Nest deferred light-meta queue.
   * Soft-fails (available: false) when Nest has not shipped claim yet.
   */
  async claimFanficDetect(
    body: FanficDetectClaimBody = {},
  ): Promise<{ result: FanficDetectClaimResult | null; available: boolean }> {
    try {
      const result = await this.request<FanficDetectClaimResult>(
        `/fanfic-detect/claim`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      return {
        result: {
          items: result?.items ?? [],
          leaseId: result?.leaseId,
          claimId: result?.claimId,
        },
        available: true,
      };
    } catch (err) {
      if (
        err instanceof BookOrbitApiError &&
        (err.status === 404 || err.status === 501)
      ) {
        return { result: null, available: false };
      }
      throw err;
    }
  }

  /**
   * POST /fanfic-detect/complete — ack a claimed detect item.
   * Soft no-op when missing; report-update also acks on Nest.
   */
  async completeFanficDetect(body: FanficDetectCompleteBody): Promise<boolean> {
    try {
      await this.request(`/fanfic-detect/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return true;
    } catch (err) {
      if (
        err instanceof BookOrbitApiError &&
        (err.status === 404 || err.status === 501)
      ) {
        return false;
      }
      throw err;
    }
  }

  /**
   * Optional POST /fanfic-detect/progress for library Checking UX.
   * Soft no-op when Nest has not shipped it.
   */
  async reportFanficDetectProgress(
    body: FanficDetectProgressBody,
  ): Promise<boolean> {
    try {
      await this.request(`/fanfic-detect/progress`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return true;
    } catch (err) {
      if (
        err instanceof BookOrbitApiError &&
        (err.status === 404 || err.status === 501)
      ) {
        return false;
      }
      throw err;
    }
  }

  /**
   * GET /books/:bookId/fanfic-watch — used by wake-on-click Pull when BookOrbit
   * only sends `{ type: "FANFIC_PULL_UPDATE", bookId }`.
   * Returns null when no watch / endpoint missing (404/501).
   */
  async getFanficWatch(bookId: number): Promise<FanficWatch | null> {
    try {
      const watch = await this.request<FanficWatch | null>(
        `/books/${bookId}/fanfic-watch`,
      );
      return watch ?? null;
    } catch (err) {
      if (
        err instanceof BookOrbitApiError &&
        (err.status === 404 || err.status === 501)
      ) {
        return null;
      }
      throw err;
    }
  }

  /**
   * PUT /books/:bookId/fanfic-watch — create/update Watch (and optional autoPull).
   * Returns null when endpoint missing (404/501).
   * If `autoPull` is rejected (400 before BookOrbit ships the field), retries without it.
   */
  async upsertFanficWatch(
    bookId: number,
    body: UpsertFanficWatchBody,
  ): Promise<FanficWatch | null> {
    const put = (payload: UpsertFanficWatchBody) =>
      this.request<FanficWatch>(`/books/${bookId}/fanfic-watch`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

    try {
      return await put(body);
    } catch (err) {
      if (
        err instanceof BookOrbitApiError &&
        (err.status === 404 || err.status === 501)
      ) {
        return null;
      }
      if (
        err instanceof BookOrbitApiError &&
        err.status === 400 &&
        body.autoPull !== undefined
      ) {
        const { autoPull: _omit, ...withoutAutoPull } = body;
        try {
          return await put(withoutAutoPull);
        } catch (retryErr) {
          if (
            retryErr instanceof BookOrbitApiError &&
            (retryErr.status === 404 || retryErr.status === 501)
          ) {
            return null;
          }
          throw retryErr;
        }
      }
      throw err;
    }
  }

  /** POST /books/:bookId/fanfic-watch/report-update after a light meta check. */
  async reportFanficWatchUpdate(
    bookId: number,
    body: FanficReportUpdateBody,
  ): Promise<void> {
    try {
      await this.request(`/books/${bookId}/fanfic-watch/report-update`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (err) {
      if (
        err instanceof BookOrbitApiError &&
        (err.status === 404 || err.status === 501)
      ) {
        return;
      }
      throw err;
    }
  }

  /**
   * Browser-assisted AO3 light-meta after Nest Scan hits 429/timeout.
   * Posts navigate/work HTML; Nest parses chapter count + report-update.
   */
  async reportAssistedLightMeta(
    bookId: number,
    body: { url: string; html: string },
  ): Promise<{ updateAvailable?: boolean }> {
    return this.request(`/books/${bookId}/fanfic-watch/assisted-light-meta`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: body.url,
        html: body.html,
      }),
    });
  }

  /**
   * POST /books/:bookId/fanfic-watch/pull-progress while Pull is in flight.
   * BookOrbit should echo this on FanficWatch.pullProgress for the Details UI.
   * 404/501 = endpoint not shipped yet → silent no-op.
   */
  async reportFanficPullProgress(
    bookId: number,
    body: FanficPullProgressBody,
  ): Promise<void> {
    try {
      await this.request(`/books/${bookId}/fanfic-watch/pull-progress`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (err) {
      if (
        err instanceof BookOrbitApiError &&
        (err.status === 404 || err.status === 501)
      ) {
        return;
      }
      throw err;
    }
  }

  /**
   * In-place EPUB replace for Pull (same book_files.id).
   * POST /books/:bookId/fanfic-watch/replace?chapterCount&wordCount&updatedAt&site
   * Multipart field `file`. Clears updateAvailable / pullRequestedAt server-side.
   * Do not fall back to delete+add for Pull.
   */
  async replaceFanficWatchEpub(
    bookId: number,
    file: Blob,
    filename: string,
    meta: FanficReplaceMeta,
    onProgress?: (detail: string) => void,
  ): Promise<FanficReplaceResult> {
    onProgress?.("Replacing EPUB in place…");
    const qs = new URLSearchParams();
    qs.set("chapterCount", String(meta.chapterCount));
    if (typeof meta.wordCount === "number")
      qs.set("wordCount", String(meta.wordCount));
    if (meta.updatedAt) qs.set("updatedAt", meta.updatedAt);
    if (meta.site) qs.set("site", meta.site);

    const form = new FormData();
    form.append("file", file, filename);
    const res = await fetch(
      `${this.apiRoot()}/books/${bookId}/fanfic-watch/replace?${qs.toString()}`,
      {
        method: "POST",
        headers: this.headers(),
        body: form,
      },
    );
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
          : `Fanfic replace failed (${res.status})`;
      throw new BookOrbitApiError(message, res.status, body);
    }
    return this.parseJson<FanficReplaceResult>(res);
  }
}
