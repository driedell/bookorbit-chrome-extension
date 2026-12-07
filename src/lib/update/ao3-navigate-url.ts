/** Small AO3 chapter-index page for light-meta (matches Nest ao3NavigateUrl). */
export function ao3NavigateUrl(workUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(workUrl);
  } catch {
    return workUrl;
  }
  const m = parsed.pathname.match(/\/works\/(\d+)/);
  if (!m) {
    parsed.searchParams.set("view_adult", "true");
    return parsed.toString();
  }
  parsed.pathname = `/works/${m[1]}/navigate`;
  parsed.search = "";
  parsed.hash = "";
  parsed.searchParams.set("view_adult", "true");
  return parsed.toString();
}
