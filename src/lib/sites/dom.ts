export function textContent(el: Element | null | undefined): string {
  return (el?.textContent || "").replace(/\s+/g, " ").trim();
}

export async function fetchDocument(url: string): Promise<Document> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error(`Failed to fetch (${res.status}): ${url}`);
  const html = await res.text();
  return new DOMParser().parseFromString(html, "text/html");
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
