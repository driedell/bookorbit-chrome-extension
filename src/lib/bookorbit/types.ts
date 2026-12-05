export interface AuthMeResponse {
  id: number;
  username: string;
  name?: string | null;
  email?: string | null;
  authenticationMethod?: string;
  permissions: string[];
  isSuperuser?: boolean;
}

export interface UploadCapabilitiesLibrary {
  id: number;
  name: string;
  allowedFormats: string[];
  organizationMode: "book_per_file" | "book_per_folder";
  folders: { id: number; name: string }[];
}

export interface UploadCapabilitiesResponse {
  maxFileSizeBytes: number;
  chunkSizeBytes: number;
  supportedFormats: string[];
  canUploadToLibrary: boolean;
  canUseBookDock: boolean;
  libraries: UploadCapabilitiesLibrary[];
}

export interface UploadResult {
  bookId: number;
  filename: string;
  format: string;
  sizeBytes: number;
}

export type UploadTarget =
  | { kind: "library"; libraryId: number; folderId?: number }
  | { kind: "existing_book"; bookId: number };

export interface CreateUploadSessionRequest {
  filename: string;
  sizeBytes: number;
  idempotencyKey: string;
  target: UploadTarget;
  contentType?: string;
}

export interface BookFileRef {
  id: number;
  format: string | null;
  role: string;
  filename?: string | null;
  sizeBytes?: number | null;
}

export interface BookCard {
  id: number;
  libraryId?: number;
  title: string | null;
  files: BookFileRef[];
  customMetadata?: Array<{ fieldId: number; value: string | number | boolean | string[] | null }>;
}

export interface BooksPage {
  items: BookCard[];
  total: number;
  page: number;
  size: number;
}

export interface BookDetail {
  id: number;
  libraryId: number;
  files: BookFileRef[];
}

export interface UploadSessionResponse {
  id: string;
  filename: string;
  sizeBytes: number;
  receivedBytes: number;
  chunkSizeBytes: number;
  status: string;
  bookId?: number | null;
  errorMessage?: string | null;
}

export type CustomMetadataFieldType = "text" | "url" | "number" | "date" | "boolean" | "list";

export interface CustomMetadataFieldSummary {
  id: number;
  label: string;
  type: CustomMetadataFieldType;
  displayOrder: number;
  archivedAt: string | null;
  enabledLibraryIds: number[];
}

export interface CreateCustomMetadataFieldDto {
  label: string;
  type: CustomMetadataFieldType;
  displayOrder?: number;
  enabledLibraryIds?: number[];
}

export interface UpdateCustomMetadataFieldDto {
  label?: string;
  displayOrder?: number;
  enabledLibraryIds?: number[];
}

/** Full field definition returned by create/update (superset of summary). */
export interface CustomMetadataFieldDefinition extends CustomMetadataFieldSummary {
  key?: string;
}

export interface UpdateBookMetadataDto {
  title?: string;
  authors?: string[];
  description?: string;
  language?: string;
  tags?: string[];
  genres?: string[];
  seriesName?: string | null;
  /** Must match /^\d+(?:\.\d+)?$/ as a string when set. */
  seriesIndex?: string | null;
  publishedDate?: string | null;
  publishedYear?: number | null;
  customMetadata?: Array<{ fieldId: number; value: string | number | boolean | string[] | null }>;
  /** BookOrbit enables fanfic Watch after Send when a Link URL is present. */
  enableFanficWatch?: boolean;
}

export const REQUIRED_UPLOAD_PERMISSION = "library_upload";
export const REQUIRED_METADATA_PERMISSION = "library_edit_metadata";
/** Needed to delete the previous EPUB when overwriting by Link URL. */
export const REQUIRED_DELETE_PERMISSION = "library_delete_books";
/** Needed to auto-create / enable fanfic custom metadata fields. */
export const OPTIONAL_MANAGE_LIBRARIES_PERMISSION = "manage_libraries";
export const UPLOAD_CHUNK_FALLBACK_BYTES = 16 * 1024 * 1024;

/** Re-export update-scan DTOs used by the BookOrbit client. */
export type {
  FanficReplaceMeta,
  FanficReplaceResult,
  FanficReportUpdateBody,
  FanficWatch,
  UpsertFanficWatchBody,
} from "../update/types";
