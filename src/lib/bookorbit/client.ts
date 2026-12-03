import type {
  AuthMeResponse,
  CreateUploadSessionRequest,
  CustomMetadataFieldSummary,
  UpdateBookMetadataDto,
  UploadCapabilitiesResponse,
  UploadResult,
  UploadSessionResponse,
} from "./types";
import {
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

  async validateKey(): Promise<{ me: AuthMeResponse; missing: string[] }> {
    const me = await this.getMe();
    const perms = new Set(me.permissions ?? []);
    const hasAll = perms.has("*") || Boolean(me.isSuperuser);
    const missing: string[] = [];
    if (!hasAll && !perms.has(REQUIRED_UPLOAD_PERMISSION)) missing.push(REQUIRED_UPLOAD_PERMISSION);
    if (!hasAll && !perms.has(REQUIRED_METADATA_PERMISSION)) missing.push(REQUIRED_METADATA_PERMISSION);
    return { me, missing };
  }

  async getUploadCapabilities(): Promise<UploadCapabilitiesResponse> {
    return this.request<UploadCapabilitiesResponse>("/uploads/capabilities");
  }

  async listActiveCustomMetadataFields(): Promise<CustomMetadataFieldSummary[]> {
    return this.request<CustomMetadataFieldSummary[]>("/custom-metadata/fields/active");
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

    if (file.size <= maxDirect) {
      onProgress?.("Uploading EPUB…");
      return this.multipartUpload(libraryId, file, filename, folderId);
    }

    onProgress?.("Starting chunked upload…");
    return this.chunkedUpload(libraryId, file, filename, folderId, chunkSize, onProgress);
  }

  private async multipartUpload(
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

  private async chunkedUpload(
    libraryId: number,
    file: Blob,
    filename: string,
    folderId: number | null | undefined,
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
      target: {
        kind: "library",
        libraryId,
        ...(folderId != null ? { folderId } : {}),
      },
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
    if (!completed.bookId) {
      throw new BookOrbitApiError(
        completed.errorMessage || "Upload completed without a bookId",
        500,
        completed,
      );
    }
    return {
      bookId: completed.bookId,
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
}
