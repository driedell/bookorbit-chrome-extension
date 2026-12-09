/** @vitest-environment happy-dom */
import { describe, expect, it, vi } from "vitest";
import {
  IMAGE_FETCH_TIMEOUT_MS,
  rewriteHtmlImagesForEpub,
  type EpubEmbeddedImage,
} from "./images";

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
      expect(html).toContain('src="../images/img-0001.jpg"');
      expect(html).not.toContain("data-src");
      expect(collected).toHaveLength(1);
      expect(collected[0]?.href).toBe("images/img-0001.jpg");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("soft-skips when CDN fetch throws Failed to fetch", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;

    try {
      const collected: EpubEmbeddedImage[] = [];
      const cache = new Map<string, EpubEmbeddedImage | null>();
      const html = await rewriteHtmlImagesForEpub(
        `<img src="https://cdn.example.com/hang.jpg"/>`,
        "https://cdn.example.com/",
        1,
        { n: 0 },
        collected,
        cache,
      );
      expect(html).toContain("cdn.example.com/hang.jpg");
      expect(collected).toHaveLength(0);
      expect(cache.get("https://cdn.example.com/hang.jpg")).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("aborts hung fetches via timeout signal without throwing", async () => {
    vi.useFakeTimers();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = ((
      _input: RequestInfo | URL,
      init?: RequestInit,
    ) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) return;
        if (signal.aborted) {
          reject(new DOMException("Aborted", "AbortError"));
          return;
        }
        signal.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      })) as typeof fetch;

    try {
      const collected: EpubEmbeddedImage[] = [];
      const cache = new Map<string, EpubEmbeddedImage | null>();
      const pending = rewriteHtmlImagesForEpub(
        `<img src="https://cdn.example.com/hang.jpg"/>`,
        "https://cdn.example.com/",
        1,
        { n: 0 },
        collected,
        cache,
      );
      await vi.advanceTimersByTimeAsync(IMAGE_FETCH_TIMEOUT_MS + 25);
      const html = await pending;
      expect(html).toContain("hang.jpg");
      expect(collected).toHaveLength(0);
    } finally {
      globalThis.fetch = originalFetch;
      vi.useRealTimers();
    }
  }, 15_000);
});
