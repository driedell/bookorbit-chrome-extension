/** Download chapter/note images and rewrite <img> src to packaged EPUB paths. */

export type EpubEmbeddedImage = {
  /** Manifest id, e.g. img-ch1-1 */
  id: string;
  /** Path relative to OEBPS/, e.g. images/ch-0001-01.jpg */
  href: string;
  mediaType: string;
  bytes: Uint8Array;
};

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
    // Take the last (usually largest) candidate: "url 1x, url2 2x"
    const last = srcset
      .split(",")
      .map((p) => p.trim().split(/\s+/)[0] || "")
      .filter(Boolean)
      .pop();
    if (last) candidates.push(last);
  }
  return candidates.find((c) => c && !c.startsWith("data:")) || "";
}

async function fetchImageBytes(
  absoluteUrl: string,
): Promise<{ bytes: Uint8Array; contentType: string | null } | null> {
  try {
    const res = await fetch(absoluteUrl, { credentials: "omit" });
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!buf.length) return null;
    return { bytes: buf, contentType: res.headers.get("content-type") };
  } catch {
    return null;
  }
}

/**
 * Rewrite remote <img> tags in an HTML fragment to `../images/...` and collect
 * bytes for the EPUB package. Failed downloads leave the original src.
 */
export async function rewriteHtmlImagesForEpub(
  html: string,
  baseUrl: string,
  chapterIndex: number,
  counter: { n: number },
  collected: EpubEmbeddedImage[],
  cache: Map<string, EpubEmbeddedImage | null>,
): Promise<string> {
  if (!html?.trim() || typeof DOMParser === "undefined") return html;

  const parser = new DOMParser();
  const doc = parser.parseFromString(
    `<div id="root">${html}</div>`,
    "text/html",
  );
  const root = doc.getElementById("root");
  if (!root) return html;

  const imgs = Array.from(root.querySelectorAll("img"));
  for (const img of imgs) {
    const raw = pickImgSource(img);
    if (!raw) continue;

    let absolute: string;
    try {
      absolute = new URL(raw, baseUrl || undefined).href;
    } catch {
      continue;
    }
    if (!/^https?:\/\//i.test(absolute)) continue;

    let embedded = cache.get(absolute);
    if (embedded === undefined) {
      const fetched = await fetchImageBytes(absolute);
      if (!fetched) {
        cache.set(absolute, null);
        embedded = null;
      } else {
        counter.n += 1;
        const ext = extFromUrlOrType(absolute, fetched.contentType);
        const href = `images/ch-${String(chapterIndex).padStart(4, "0")}-${String(counter.n).padStart(2, "0")}.${ext}`;
        embedded = {
          id: `img-ch${chapterIndex}-${counter.n}`,
          href,
          mediaType: mediaTypeForExt(ext),
          bytes: fetched.bytes,
        };
        cache.set(absolute, embedded);
        collected.push(embedded);
      }
    }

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
