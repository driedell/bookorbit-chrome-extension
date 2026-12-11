import JSZip from "jszip";
import { publicationDateForBookOrbit, sanitizeSeriesIndex } from "../bookorbit/metadata";
import type { WorkSnapshot } from "../sites/types";
import { ensureNumberedChapterTitle } from "./chapter-title";
import {
  applyImageCacheToHtml,
  collectRemoteImageUrls,
  fetchImagesForEpub,
  type EpubEmbeddedImage,
  type ImageEmbedProgressFn,
} from "./images";
import { escapeXml, sanitizeFilename, sanitizeHtmlToXhtml } from "./sanitize";

export interface EpubBuildResult {
  blob: Blob;
  filename: string;
  sizeBytes: number;
  /** How many remote images were packaged (failures soft-skipped). */
  embeddedImageCount?: number;
}

export type EpubBuildProgressFn = (
  stage: "images" | "zip",
  detail: string,
  percent?: number,
) => void;

function chapterFilename(index: number): string {
  return `chapters/chapter-${String(index).padStart(4, "0")}.xhtml`;
}

function buildLabeledAside(
  className: string,
  label: string,
  html: string | undefined,
): string {
  if (!html?.trim()) return "";
  return `    <aside class="${className}" epub:type="bridgehead">
      <p class="preface-label"><strong>${escapeXml(label)}</strong></p>
      ${sanitizeHtmlToXhtml(html)}
    </aside>
`;
}

function buildChapterXhtml(
  title: string,
  bodyHtml: string,
  summaryHtml?: string,
  notesBeforeHtml?: string,
  notesAfterHtml?: string,
): string {
  const safeTitle = escapeXml(title);
  const summary = buildLabeledAside("chapter-summary", "Summary:", summaryHtml);
  const notesBefore = buildLabeledAside("chapter-notes chapter-notes-before", "Notes:", notesBeforeHtml);
  const notesAfter = buildLabeledAside("chapter-notes chapter-notes-after", "Notes:", notesAfterHtml);
  const body = sanitizeHtmlToXhtml(bodyHtml);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en">
<head>
  <meta charset="UTF-8"/>
  <title>${safeTitle}</title>
  <link rel="stylesheet" type="text/css" href="../styles/stylesheet.css"/>
</head>
<body>
  <section epub:type="chapter">
    <h1>${safeTitle}</h1>
${summary}${notesBefore}    ${body}
${notesAfter}  </section>
</body>
</html>`;
}

function displayChapterTitle(ch: { index: number; title?: string }): string {
  return ensureNumberedChapterTitle(ch.title, ch.index);
}

function buildNav(work: WorkSnapshot): string {
  const items = work.chapters
    .map(
      (ch) =>
        `      <li><a href="${chapterFilename(ch.index)}">${escapeXml(displayChapterTitle(ch))}</a></li>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en">
<head>
  <meta charset="UTF-8"/>
  <title>Table of Contents</title>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Table of Contents</h1>
    <ol>
${items}
    </ol>
  </nav>
</body>
</html>`;
}

function buildNcx(work: WorkSnapshot, bookId: string): string {
  const navPoints = work.chapters
    .map(
      (ch, i) => `    <navPoint id="navPoint-${ch.index}" playOrder="${i + 1}">
      <navLabel><text>${escapeXml(displayChapterTitle(ch))}</text></navLabel>
      <content src="${chapterFilename(ch.index)}"/>
    </navPoint>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeXml(bookId)}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${escapeXml(work.title)}</text></docTitle>
  <navMap>
${navPoints}
  </navMap>
</ncx>`;
}

function buildSeriesMeta(work: WorkSnapshot): string {
  const seriesName = work.seriesName?.trim();
  const seriesIndex = sanitizeSeriesIndex(work.seriesIndex);
  // BookOrbit's OPF parser prefers calibre:series; include EPUB3 collection too for other tools.
  // Embedding series in the EPUB stops async upload extract from wiping a post-upload metadata PATCH.
  if (!seriesName || !seriesIndex) return "";
  return (
    `    <meta name="calibre:series" content="${escapeXml(seriesName)}"/>\n` +
    `    <meta name="calibre:series_index" content="${escapeXml(seriesIndex)}"/>\n` +
    `    <meta id="series" property="belongs-to-collection">${escapeXml(seriesName)}</meta>\n` +
    `    <meta refines="#series" property="collection-type">series</meta>\n` +
    `    <meta refines="#series" property="group-position">${escapeXml(seriesIndex)}</meta>\n`
  );
}

function buildOpf(
  work: WorkSnapshot,
  bookId: string,
  hasCover: boolean,
  embeddedImages: EpubEmbeddedImage[],
): string {
  const creators = (work.authors.length ? work.authors : ["Unknown"])
    .map((a) => `    <dc:creator>${escapeXml(a)}</dc:creator>`)
    .join("\n");
  const language = escapeXml(work.language || "en");
  const description = work.summary ? `    <dc:description>${escapeXml(work.summary)}</dc:description>\n` : "";
  const source = `    <dc:source>${escapeXml(work.sourceUrl)}</dc:source>\n`;
  // BookOrbit Published = Updated (most recent); embed so file extract matches Send/Pull patch.
  const pub = publicationDateForBookOrbit(work);
  const dateMeta = pub.publishedDate
    ? `    <dc:date>${escapeXml(pub.publishedDate)}</dc:date>\n`
    : pub.publishedYear != null
      ? `    <dc:date>${escapeXml(String(pub.publishedYear))}</dc:date>\n`
      : "";
  const seriesMeta = buildSeriesMeta(work);
  const manifestChapters = work.chapters
    .map(
      (ch) =>
        `    <item id="chapter-${ch.index}" href="${chapterFilename(ch.index)}" media-type="application/xhtml+xml"/>`,
    )
    .join("\n");
  const spine = work.chapters.map((ch) => `    <itemref idref="chapter-${ch.index}"/>`).join("\n");
  const coverMeta = hasCover ? `    <meta name="cover" content="cover-image"/>\n` : "";
  const coverItem = hasCover
    ? `    <item id="cover-image" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>\n`
    : "";
  const imageItems = embeddedImages
    .map(
      (img) =>
        `    <item id="${escapeXml(img.id)}" href="${escapeXml(img.href)}" media-type="${escapeXml(img.mediaType)}"/>`,
    )
    .join("\n");
  const imageBlock = imageItems ? `${imageItems}\n` : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="BookId" version="3.0" xml:lang="${language}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:identifier id="BookId">${escapeXml(bookId)}</dc:identifier>
    <dc:title>${escapeXml(work.title)}</dc:title>
${creators}
    <dc:language>${language}</dc:language>
${description}${source}${dateMeta}${seriesMeta}${coverMeta}    <meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d{3}Z$/, "Z")}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="css" href="styles/stylesheet.css" media-type="text/css"/>
${coverItem}${imageBlock}${manifestChapters}
  </manifest>
  <spine toc="ncx">
${spine}
  </spine>
</package>`;
}

const STYLESHEET = `body {
  font-family: serif;
  line-height: 1.5;
  margin: 1em;
}
h1 { font-size: 1.4em; margin-bottom: 0.8em; }
.chapter-summary,
.chapter-notes {
  margin: 0 0 1.2em;
  padding-bottom: 0.8em;
  border-bottom: 1px solid #ccc;
}
.chapter-summary { font-style: italic; }
.chapter-notes-after {
  margin-top: 1.2em;
  border-bottom: 0;
  border-top: 1px solid #ccc;
  padding-top: 0.8em;
  padding-bottom: 0;
}
.preface-label { margin: 0 0 0.4em; font-style: normal; }
.chapter-summary p,
.chapter-notes p { margin: 0.4em 0; }
.chapter-notes img,
img { max-width: 100%; height: auto; }
p { margin: 0.6em 0; }
`;

async function maybeFetchCover(coverUrl?: string): Promise<Uint8Array | null> {
  if (!coverUrl) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(coverUrl, { signal: controller.signal });
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.length ? buf : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function buildEpub(
  work: WorkSnapshot,
  opts?: { onProgress?: EpubBuildProgressFn },
): Promise<EpubBuildResult> {
  if (!work.chapters.length) {
    throw new Error("Cannot build EPUB: no chapters");
  }
  for (const ch of work.chapters) {
    if (!ch.html?.trim()) {
      throw new Error(`Chapter ${ch.index} has no HTML content`);
    }
  }

  const bookId = `${work.source}:${work.externalId}`;
  const coverBytes = await maybeFetchCover(work.coverUrl);
  const zip = new JSZip();

  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.folder("META-INF")?.file(
    "container.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
  );

  const oebps = zip.folder("OEBPS");
  if (!oebps) throw new Error("Failed to create OEBPS folder");

  // Collect every remote image URL once, fetch with timeout+concurrency (soft-skip failures).
  const allUrls: string[] = [];
  for (const ch of work.chapters) {
    const base = ch.url || work.sourceUrl;
    for (const fragment of [
      ch.html,
      ch.summaryHtml,
      ch.notesBeforeHtml,
      ch.notesAfterHtml,
    ]) {
      if (fragment) allUrls.push(...collectRemoteImageUrls(fragment, base));
    }
  }

  const imageProgress: ImageEmbedProgressFn = (detail, done, total) => {
    const pct =
      total > 0 ? 40 + Math.round((done / total) * 15) : 42;
    opts?.onProgress?.("images", detail, pct);
  };
  opts?.onProgress?.(
    "images",
    allUrls.length
      ? `Embedding images 0/${new Set(allUrls).size}…`
      : "Building EPUB…",
    40,
  );

  const imageCache = await fetchImagesForEpub(allUrls, {
    onProgress: imageProgress,
    idCounter: { n: 0 },
  });
  const embeddedImages: EpubEmbeddedImage[] = [];
  for (const v of imageCache.values()) {
    if (v) embeddedImages.push(v);
  }

  const rewrittenChapters = work.chapters.map((ch) => {
    const base = ch.url || work.sourceUrl;
    return {
      index: ch.index,
      html: applyImageCacheToHtml(ch.html || "", base, imageCache),
      summaryHtml: ch.summaryHtml
        ? applyImageCacheToHtml(ch.summaryHtml, base, imageCache)
        : undefined,
      notesBeforeHtml: ch.notesBeforeHtml
        ? applyImageCacheToHtml(ch.notesBeforeHtml, base, imageCache)
        : undefined,
      notesAfterHtml: ch.notesAfterHtml
        ? applyImageCacheToHtml(ch.notesAfterHtml, base, imageCache)
        : undefined,
    };
  });

  opts?.onProgress?.("zip", "Packaging EPUB…", 56);

  oebps.file(
    "content.opf",
    buildOpf(work, bookId, Boolean(coverBytes), embeddedImages),
  );
  oebps.file("nav.xhtml", buildNav(work));
  oebps.file("toc.ncx", buildNcx(work, bookId));
  oebps.folder("styles")?.file("stylesheet.css", STYLESHEET);

  const imagesFolder = oebps.folder("images");
  if (coverBytes) {
    imagesFolder?.file("cover.jpg", coverBytes);
  }
  for (const img of embeddedImages) {
    const name = img.href.replace(/^images\//, "");
    imagesFolder?.file(name, img.bytes);
  }

  for (const ch of work.chapters) {
    const rewritten = rewrittenChapters.find((r) => r.index === ch.index)!;
    oebps.file(
      chapterFilename(ch.index),
      buildChapterXhtml(
        displayChapterTitle(ch),
        rewritten.html,
        rewritten.summaryHtml,
        rewritten.notesBeforeHtml,
        rewritten.notesAfterHtml,
      ),
    );
  }

  const blob = await zip.generateAsync({
    type: "blob",
    mimeType: "application/epub+zip",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  const author = work.authors[0] || "Unknown";
  const filename = `${sanitizeFilename(work.title)} - ${sanitizeFilename(author)}.epub`;
  return {
    blob,
    filename,
    sizeBytes: blob.size,
    embeddedImageCount: embeddedImages.length,
  };
}
