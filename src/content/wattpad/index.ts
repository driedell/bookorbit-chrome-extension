import { installContentListener } from "../../lib/sites/content-listener";
import { scrapeWorkMetadataAsync, scrapeWorkWithChapters } from "./scrape";

installContentListener({
  scrapeMetadata: scrapeWorkMetadataAsync,
  scrapeWithChapters: scrapeWorkWithChapters,
});
