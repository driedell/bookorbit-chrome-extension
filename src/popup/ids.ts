/** Ids that must exist in popup/index.html for Send to work. */
export const POPUP_REQUIRED_IDS = [
  "status",
  "preview",
  "work-source",
  "work-title",
  "work-authors",
  "work-meta",
  "work-summary",
  "scrape-warnings",
  "destination",
  "destination-text",
  "folder",
  "send",
  "progress",
  "bar-fill",
  "progress-text",
  "success",
  "book-id",
  "meta-warnings",
  "error",
  "error-text",
  "open-options",
] as const;

/** Optional controls — never assume present; always optional-bind. */
export const POPUP_OPTIONAL_IDS = ["open-options-dest", "check-updates"] as const;
