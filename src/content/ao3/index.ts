import { installContentListener } from "../../lib/sites/content-listener";
import { scrapeWorkMetadata, scrapeWorkWithChapters } from "./scrape";

installContentListener({
  scrapeMetadata: scrapeWorkMetadata,
  scrapeWithChapters: (onProgress) => scrapeWorkWithChapters(true, onProgress),
});
