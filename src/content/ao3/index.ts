import { installContentListener } from "../../lib/sites/content-listener";
import {
  scrapeSeriesMetadata,
  scrapeSeriesWithWorks,
  scrapeWorkMetadata,
  scrapeWorkWithChapters,
} from "./scrape";
import { seriesIdFromPath } from "./series";

const onSeriesPage = !!seriesIdFromPath(location.pathname);

installContentListener({
  scrapeMetadata: () => {
    if (onSeriesPage) {
      throw new Error("Use GET_SERIES_SNAPSHOT on AO3 series pages.");
    }
    return scrapeWorkMetadata();
  },
  scrapeWithChapters: (onProgress) => {
    if (onSeriesPage) {
      throw new Error("Use GET_SERIES_SNAPSHOT on AO3 series pages.");
    }
    return scrapeWorkWithChapters(true, onProgress);
  },
  scrapeSeriesMetadata: onSeriesPage ? scrapeSeriesMetadata : undefined,
  scrapeSeriesWithWorks: onSeriesPage ? scrapeSeriesWithWorks : undefined,
});
