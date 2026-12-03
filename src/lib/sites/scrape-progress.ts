/** Chapter/part scrape progress. Optional current/total feed Pull + Send UIs. */
export type ScrapeProgressFn = (
  detail: string,
  percent?: number,
  current?: number,
  total?: number,
) => void;

/** Fire-and-forget progress to the popup (and any other extension listeners). */
export function emitScrapeProgress(
  detail: string,
  opts?: { percent?: number; current?: number; total?: number },
): void {
  const percent =
    opts?.percent ??
    (opts?.current != null && opts?.total
      ? Math.round((opts.current / opts.total) * 100)
      : undefined);
  try {
    void chrome.runtime
      .sendMessage({
        type: "SEND_PROGRESS",
        stage: "chapters",
        detail,
        percent,
        current: opts?.current,
        total: opts?.total,
      })
      .catch(() => {
        /* popup may be closed */
      });
  } catch {
    /* ignore */
  }
}

export function chapterProgressDetail(current: number, total: number, label = "chapter"): string {
  return `Fetching ${label} ${current}/${total}…`;
}
