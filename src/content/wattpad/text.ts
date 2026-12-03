/** Wattpad `text_url` is an object `{ text: string }`, not a bare URL string. */
export type WattpadTextUrlField = string | { text?: string; refresh_token?: string } | null | undefined;

/**
 * Resolve a fetchable storytext URL from API `text_url`.
 * API returns e.g. `{ text: "https://www.wattpad.com/apiv2/?m=storytext&id=123&page=" }`.
 * Empty `page=` returns the full chapter; do not coerce the object with String().
 */
export function resolveWattpadTextUrl(textUrl: WattpadTextUrlField): string | null {
  if (!textUrl) return null;
  if (typeof textUrl === "string") {
    const t = textUrl.trim();
    return t && t !== "[object Object]" ? t : null;
  }
  if (typeof textUrl === "object" && typeof textUrl.text === "string") {
    const t = textUrl.text.trim();
    return t || null;
  }
  return null;
}

/** Direct apiv2 storytext URL (full chapter; omit page= to avoid partial pages). */
export function storytextUrlForPart(partId: number | string): string {
  return `https://www.wattpad.com/apiv2/?m=storytext&id=${encodeURIComponent(String(partId))}`;
}

export function normalizeWattpadPartHtml(body: string): string {
  const trimmed = body.trim();
  if (!trimmed) return "";
  if (trimmed.includes("<")) return trimmed;
  return trimmed
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p>${line}</p>`)
    .join("\n");
}
