/** @vitest-environment happy-dom */
import { describe, expect, it } from "vitest";
import { rewriteHtmlImagesForEpub, type EpubEmbeddedImage } from "./images";

describe("rewriteHtmlImagesForEpub", () => {
  it("rewrites data-src lazy images and dedupes by absolute URL", async () => {
    const bytes = Uint8Array.from([1, 2, 3, 4]);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(bytes, {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      })) as typeof fetch;

    try {
      const collected: EpubEmbeddedImage[] = [];
      const cache = new Map<string, EpubEmbeddedImage | null>();
      const counter = { n: 0 };
      const html = await rewriteHtmlImagesForEpub(
        `<p><img data-src="/uploads/a.jpg" alt="a"/><img src="https://cdn.example.com/uploads/a.jpg"/></p>`,
        "https://cdn.example.com/page",
        2,
        counter,
        collected,
        cache,
      );
      expect(html).toContain('src="../images/ch-0002-01.jpg"');
      expect(html).not.toContain("data-src");
      expect(collected).toHaveLength(1);
      expect(collected[0]?.href).toBe("images/ch-0002-01.jpg");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
