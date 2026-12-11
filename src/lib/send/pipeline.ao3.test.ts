import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../bookorbit/settings", () => ({
  ensureHostPermission: vi.fn(async () => undefined),
  loadSettings: vi.fn(async () => ({
    apiKey: "bok_test",
    baseUrl: "http://127.0.0.1:3001",
    defaultWatchForUpdates: true,
    defaultAutoPullUpdates: false,
    lastLibraryId: 1,
    lastFolderId: null,
  })),
  saveSettings: vi.fn(async () => undefined),
}));

vi.mock("../epub/builder", () => ({
  buildEpub: vi.fn(async () => ({
    blob: new Blob(["epub"], { type: "application/epub+zip" }),
    filename: "Cadmean-Victory.epub",
  })),
}));

vi.mock("../bookorbit/fanfic-fields", () => ({
  ensureFanficCustomFields: vi.fn(async () => ({
    fields: [
      {
        id: 10,
        label: "Link",
        type: "url",
        displayOrder: 1,
        archivedAt: null,
        enabledLibraryIds: [1],
      },
    ],
    created: [],
    enabled: [],
    warnings: [],
    canManageLibraries: true,
  })),
}));

const validateKey = vi.fn(async () => ({
  me: { permissions: ["*"], isSuperuser: true },
  missing: [],
  hasDelete: true,
  hasManageLibraries: true,
}));
const findBooksByCustomUrl = vi.fn(async () => ({ items: [] }));
const getUploadCapabilities = vi.fn(async () => ({
  chunkSizeBytes: 5_000_000,
  maxFileSizeBytes: 50_000_000,
  libraries: [{ id: 1, organizationMode: "book_per_folder" }],
}));
const uploadToLibrary = vi.fn(async () => ({
  bookId: 42,
  filename: "Cadmean-Victory.epub",
  format: "epub",
  sizeBytes: 4,
}));
const patchMetadata = vi.fn(async () => ({}));
const upsertFanficWatch = vi.fn(async () => ({ bookId: 42, enabled: true }));
const getFanficWatch = vi.fn(async () => null);

vi.mock("../bookorbit/client", () => ({
  BookOrbitApiError: class BookOrbitApiError extends Error {
    constructor(
      message: string,
      readonly status: number,
      readonly body?: unknown,
    ) {
      super(message);
      this.name = "BookOrbitApiError";
    }
  },
  BookOrbitClient: class {
    validateKey = validateKey;
    findBooksByCustomUrl = findBooksByCustomUrl;
    getUploadCapabilities = getUploadCapabilities;
    uploadToLibrary = uploadToLibrary;
    patchMetadata = patchMetadata;
    upsertFanficWatch = upsertFanficWatch;
    getFanficWatch = getFanficWatch;
    listActiveCustomMetadataFields = vi.fn(async () => []);
  },
}));

const fetchFichubFfnEpub = vi.fn();
vi.mock("../fichub/client", async () => {
  const actual = await vi.importActual<typeof import("../fichub/client")>("../fichub/client");
  return {
    ...actual,
    fetchFichubFfnEpub: (...args: unknown[]) => fetchFichubFfnEpub(...args),
  };
});

import { sendLinkToBookOrbit } from "./pipeline";
import type { WorkSnapshot } from "../sites/types";
import { FichubError } from "../fichub/client";

function sampleWork(source: "ao3" | "ffn" | "wattpad" | "royalroad", chapters = 3): WorkSnapshot {
  const ids = { ao3: "12345", ffn: "11111990", wattpad: "999", royalroad: "196770" } as const;
  const urls = {
    ao3: "https://archiveofourown.org/works/12345",
    ffn: "https://www.fanfiction.net/s/11111990/1/",
    wattpad: "https://www.wattpad.com/story/999",
    royalroad: "https://www.royalroad.com/fiction/196770",
  } as const;
  return {
    source,
    sourceUrl: urls[source],
    externalId: ids[source],
    title: "Sample",
    authors: ["Author"],
    summary: "Summary",
    tags: [],
    fandoms: ["Fandom"],
    warnings: [],
    chapters: Array.from({ length: chapters }, (_, i) => ({
      index: i + 1,
      title: `Chapter ${i + 1}`,
      url: urls[source],
      html: `<p>Body ${i + 1}</p>`,
    })),
  };
}

describe("sendLinkToBookOrbit browser→upload", () => {
  beforeEach(() => {
    uploadToLibrary.mockClear();
    patchMetadata.mockClear();
    fetchFichubFfnEpub.mockReset();
  });

  it("AO3: scrapes + uploads without Nest Import", async () => {
    const result = await sendLinkToBookOrbit({
      libraryId: 1,
      url: "https://archiveofourown.org/works/12345/chapters/9",
      scrapeWork: async () => sampleWork("ao3", 122),
    });

    expect(fetchFichubFfnEpub).not.toHaveBeenCalled();
    expect(uploadToLibrary).toHaveBeenCalledOnce();
    expect(result.bookId).toBe(42);
    expect(result.browserEpub).toBe(true);
    expect(result.fichub).toBe(false);
  });

  it("Wattpad: scrapes + uploads without Nest Import", async () => {
    const result = await sendLinkToBookOrbit({
      libraryId: 1,
      url: "https://www.wattpad.com/story/999",
      scrapeWork: async () => sampleWork("wattpad", 5),
    });
    expect(result.browserEpub).toBe(true);
    expect(result.fichub).toBeFalsy();
  });

  it("Royal Road: scrapes + uploads without Nest Import", async () => {
    const result = await sendLinkToBookOrbit({
      libraryId: 1,
      url: "https://www.royalroad.com/fiction/196770/dancing-with-malfoy",
      scrapeWork: async () => sampleWork("royalroad", 3),
    });
    expect(fetchFichubFfnEpub).not.toHaveBeenCalled();
    expect(result.browserEpub).toBe(true);
    expect(result.fichub).toBeFalsy();
    expect(result.sourceUrl).toBe("https://www.royalroad.com/fiction/196770");
  });

  it("FFN: prefers FicHub EPUB then uploads", async () => {
    fetchFichubFfnEpub.mockResolvedValue({
      blob: new Blob(["fichub-epub"]),
      filename: "Grow-Young-with-Me.epub",
      work: { ...sampleWork("ffn", 1), chapters: [{ index: 1, title: "1", url: "", html: "" }] },
      warnings: [],
    });

    const result = await sendLinkToBookOrbit({
      libraryId: 1,
      url: "https://www.fanfiction.net/s/11111990/1/",
      scrapeWork: async () => {
        throw new Error("should not scrape when FicHub works");
      },
    });

    expect(fetchFichubFfnEpub).toHaveBeenCalledOnce();
    expect(uploadToLibrary).toHaveBeenCalledOnce();
    expect(result.fichub).toBe(true);
    expect(result.browserEpub).toBe(true);
  });

  it("FFN: falls back to browser scrape when FicHub fails", async () => {
    fetchFichubFfnEpub.mockRejectedValue(new FichubError("FicHub EPUB failed (err -9)", "FICHUB_ERR"));

    const result = await sendLinkToBookOrbit({
      libraryId: 1,
      url: "https://www.fanfiction.net/s/11111990/1/",
      scrapeWork: async () => sampleWork("ffn", 4),
    });

    expect(fetchFichubFfnEpub).toHaveBeenCalledOnce();
    expect(result.fichub).toBe(false);
    expect(result.browserEpub).toBe(true);
  });

  it("requires a browser scrape for AO3 Send", async () => {
    await expect(
      sendLinkToBookOrbit({
        libraryId: 1,
        url: "https://archiveofourown.org/works/12345",
      }),
    ).rejects.toThrow(/browser scrape/i);
  });

  it("Complete source keeps Watch off even when defaultWatchForUpdates is on", async () => {
    upsertFanficWatch.mockClear();
    getFanficWatch.mockResolvedValueOnce(null);

    const result = await sendLinkToBookOrbit({
      libraryId: 1,
      url: "https://archiveofourown.org/works/12345",
      scrapeWork: async () => ({ ...sampleWork("ao3", 3), complete: true }),
    });

    expect(result.watchEnabled).toBe(false);
    expect(patchMetadata).toHaveBeenCalledWith(
      42,
      expect.not.objectContaining({ enableFanficWatch: true }),
    );
    expect(upsertFanficWatch).not.toHaveBeenCalled();
  });
});
