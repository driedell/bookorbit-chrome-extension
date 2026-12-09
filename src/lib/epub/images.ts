/** Download chapter/note images and rewrite <img> src to packaged EPUB paths. */

export type EpubEmbeddedImage = {
  /** Manifest id, e.g. img-ch1-1 */
  id: string;
  /** Path relative to OEBPS/, e.g. images/ch-0001-01.jpg */
  href: string;
  mediaType: string;
  bytes: Uint8Array;
};

export type ImageEmbedProgressFn = (
  detail: string,
  done: number,
  total: number,
) => void;

/** Per-image fetch budget — hanging CDNs must not stall Send/Pull. */
export const IMAGE_FETCH_TIMEOUT_MS = 8_000;
/** Parallel CDN downloads. */
export const IMAGE_FETCH_CONCURRENCY = 4;
/** Skip absurdly large single images. */
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** Cap total embedded image payload so zip/upload stays sane. */
export const IMAGE_MAX_TOTAL_BYTES = 40 * 1024 * 1024;

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/avif": "avif",
};

function extFromUrlOrType(url: string, contentType: string | null): string {
  const mime = (contentType || "").split(";")[0]?.trim().toLowerCase() || "";
  if (mime && EXT_BY_MIME[mime]) return EXT_BY_MIME[mime]!;
  try {
    const path = new URL(url).pathname;
    const m = path.match(/\.(jpe?g|png|gif|webp|svg|avif)(?:$|\?)/i);
    if (m) {
      const e = m[1]!.toLowerCase();
      return e === "jpeg" ? "jpg" : e;
    }
  } catch {
    // ignore
  }
  return "jpg";
}

function mediaTypeForExt(ext: string): string {
  switch (ext) {
    case "png":
      return "image/png";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    case "svg":
      return "image/svg+xml";
    case "avif":
      return "image/avif";
    default:
      return "image/jpeg";
  }
}

function pickImgSource(el: Element): string {
  const attr = (name: string) => el.getAttribute(name)?.trim() || "";
  const candidates = [
    attr("src"),
    attr("data-src"),
    attr("data-original"),
    attr("data-lazy-src"),
    attr("data-url"),
  ];
  const srcset = attr("srcset");
  if (srcset) {
    const last = srcset
      .split(",")
      .map((p) => p.trim().split(/\s+/)[0] || "")
      .filter(Boolean)
      .pop();
    if (last) candidates.push(last);
  }
  return candidates.find((c) => c && !c.startsWith("data:")) || "";
}

function resolveAbsoluteUrl(raw: string, baseUrl: string): string | null {
  try {
    const absolute = new URL(raw, baseUrl || undefined).href;
    if (!/^https?:\/\//i.test(absolute)) return null;
    return absolute;
  } catch {
    return null;
  }
}

/** Collect remote image URLs from an HTML fragment (order preserved, unique later). */
export function collectRemoteImageUrls(html: string, baseUrl: string): string[] {
  if (!html?.trim() || typeof DOMParser === "undefined") return [];
  const parser = new DOMParser();
  const doc = parser.parseFromString(
    `<div id="root">${html}</div>`,
    "text/html",
  );
  const root = doc.getElementById("root");
  if (!root) return [];
  const out: string[] = [];
  for (const img of Array.from(root.querySelectorAll("img"))) {
    const raw = pickImgSource(img);
    if (!raw) continue;
    const absolute = resolveAbsoluteUrl(raw, baseUrl);
    if (absolute) out.push(absolute);
  }
  return out;
}

async function fetchImageBytes(
  absoluteUrl: string,
  timeoutMs = IMAGE_FETCH_TIMEOUT_MS,
): Promise<{ bytes: Uint8Array; contentType: string | null } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(absoluteUrl, {
      credentials: "omit",
      signal: controller.signal,
      // Avoid cookie/cors surprises; extension host perms still apply.
      redirect: "follow",
    });
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!buf.length || buf.byteLength > IMAGE_MAX_BYTES) return null;
    return { bytes: buf, contentType: res.headers.get("content-type") };
  } catch {
    // Timeout, missing host permission, CORS, DNS, etc. — soft-skip.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, Math.max(1, items.length)) },
    async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i]!, i);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

export type ImageFetchCache = Map<string, EpubEmbeddedImage | null>;

/**
 * Fetch unique image URLs with concurrency + timeout. Failures → null (soft-skip).
 * Stops accepting new successes once IMAGE_MAX_TOTAL_BYTES is reached.
 */
export async function fetchImagesForEpub(
  urls: string[],
  opts?: {
    concurrency?: number;
    onProgress?: ImageEmbedProgressFn;
    /** Shared cache across chapters (url → embedded | null). */
    cache?: ImageFetchCache;
    /** Mutable counter for unique file naming across chapters. */
    idCounter?: { n: number };
    chapterIndexForNaming?: number;
  },
): Promise<ImageFetchCache> {
  const cache = opts?.cache ?? new Map();
  const concurrency = opts?.concurrency ?? IMAGE_FETCH_CONCURRENCY;
  const idCounter = opts?.idCounter ?? { n: 0 };
  const chapterIndex = opts?.chapterIndexForNaming ?? 0;
  const unique = [...new Set(urls.filter((u) => !cache.has(u)))];
  let totalBytes = 0;
  for (const v of cache.values()) {
    if (v) totalBytes += v.bytes.byteLength;
  }

  let done = 0;
  const total = unique.length;
  opts?.onProgress?.(
    total ? `Embedding images 0/${total}…` : "No chapter images to embed",
    0,
    total,
  );

  await mapPool(unique, concurrency, async (url) => {
    if (totalBytes >= IMAGE_MAX_TOTAL_BYTES) {
      cache.set(url, null);
      done += 1;
      opts?.onProgress?.(
        `Embedding images ${done}/${total} (size cap)…`,
        done,
        total,
      );
      return;
    }

    const fetched = await fetchImageBytes(url);
    if (!fetched || totalBytes + fetched.bytes.byteLength > IMAGE_MAX_TOTAL_BYTES) {
      cache.set(url, null);
    } else {
      idCounter.n += 1;
      const ext = extFromUrlOrType(url, fetched.contentType);
      const href = `images/img-${String(idCounter.n).padStart(4, "0")}.${ext}`;
      const embedded: EpubEmbeddedImage = {
        id: `img-${idCounter.n}`,
        href,
        mediaType: mediaTypeForExt(ext),
        bytes: fetched.bytes,
      };
      cache.set(url, embedded);
      totalBytes += fetched.bytes.byteLength;
    }
    done += 1;
    opts?.onProgress?.(
      `Embedding images ${done}/${total}…`,
      done,
      total,
    );
    // chapterIndex reserved for future per-chapter naming; keep param used.
    void chapterIndex;
  });

  return cache;
}

/**
 * Rewrite remote <img> tags using a pre-filled cache. Missing/null cache
 * entries leave the original src (soft-skip).
 */
export function applyImageCacheToHtml(
  html: string,
  baseUrl: string,
  cache: ImageFetchCache,
): string {
  if (!html?.trim() || typeof DOMParser === "undefined") return html;

  const parser = new DOMParser();
  const doc = parser.parseFromString(
    `<div id="root">${html}</div>`,
    "text/html",
  );
  const root = doc.getElementById("root");
  if (!root) return html;

  for (const img of Array.from(root.querySelectorAll("img"))) {
    const raw = pickImgSource(img);
    if (!raw) continue;
    const absolute = resolveAbsoluteUrl(raw, baseUrl);
    if (!absolute) continue;

    const embedded = cache.get(absolute);
    if (!embedded) continue;

    img.setAttribute("src", `../${embedded.href}`);
    img.removeAttribute("srcset");
    img.removeAttribute("data-src");
    img.removeAttribute("data-original");
    img.removeAttribute("data-lazy-src");
    img.removeAttribute("data-url");
    img.removeAttribute("loading");
    if (!img.getAttribute("alt")) img.setAttribute("alt", "");
  }

  return root.innerHTML;
}

/**
 * Legacy single-fragment helper (tests / simple callers).
 * Fetches one fragment's images with timeout+soft-skip, then rewrites.
 */
export async function rewriteHtmlImagesForEpub(
  html: string,
  baseUrl: string,
  chapterIndex: number,
  counter: { n: number },
  collected: EpubEmbeddedImage[],
  cache: ImageFetchCache,
): Promise<string> {
  const urls = collectRemoteImageUrls(html, baseUrl);
  await fetchImagesForEpub(urls, {
    cache,
    idCounter: counter,
    chapterIndexForNaming: chapterIndex,
  });
  for (const url of urls) {
    const emb = cache.get(url);
    if (emb && !collected.some((c) => c.id === emb.id)) {
      collected.push(emb);
    }
  }
  return applyImageCacheToHtml(html, baseUrl, cache);
}
