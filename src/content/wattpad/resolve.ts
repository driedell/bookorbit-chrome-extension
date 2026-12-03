/** Parse Wattpad path: story homepage vs part/chapter page. */
export function parseWattpadPath(pathname: string): {
  kind: "story" | "part" | null;
  id: string | null;
} {
  const story = pathname.match(/^\/story\/(\d+)/);
  if (story) return { kind: "story", id: story[1] };

  // Part pages are /{partId} or /{partId}-slug — not /user/, /v/, etc.
  const part = pathname.match(/^\/(\d+)(?:-|$)/);
  if (part) return { kind: "part", id: part[1] };

  return { kind: null, id: null };
}

export interface WattpadPartParentFields {
  group_id?: number | string;
  groupId?: number | string;
  group?: { id?: number | string; title?: string; url?: string };
}

/** Prefer camelCase groupId / group.id — snake_case group_id is ignored by the API. */
export function storyIdFromPartApi(part: WattpadPartParentFields): string | null {
  const raw = part.group?.id ?? part.groupId ?? part.group_id;
  if (raw === undefined || raw === null || raw === "") return null;
  const id = String(raw).trim();
  return /^\d+$/.test(id) ? id : null;
}

/**
 * Pick parent story id from DOM links when API fails.
 * Prefer /story/ URLs whose slug shares tokens with the current part slug —
 * never the first random promo (e.g. Wattpad HQ "Community Happenings").
 */
export function storyIdFromDomLinks(
  pathname: string,
  hrefs: string[],
): string | null {
  const partSlug = pathname
    .replace(/^\/\d+-?/, "")
    .toLowerCase()
    .split("-")
    .filter((t) => t.length > 2);

  const candidates: { id: string; score: number }[] = [];
  for (const href of hrefs) {
    let path: string;
    try {
      path = new URL(href, "https://www.wattpad.com").pathname;
    } catch {
      continue;
    }
    const m = path.match(/^\/story\/(\d+)(?:-(.*))?/);
    if (!m) continue;
    const id = m[1];
    const storySlug = (m[2] || "").toLowerCase();
    let score = 0;
    if (storySlug && partSlug.length) {
      const storyTokens = new Set(storySlug.split("-").filter((t) => t.length > 2));
      score = partSlug.reduce((n, t) => n + (storyTokens.has(t) ? 1 : 0), 0);
    }
    candidates.push({ id, score });
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score || Number(a.id) - Number(b.id));
  // Require some slug overlap when we have a part slug; otherwise refuse (avoid promos).
  if (partSlug.length >= 2 && candidates[0].score < 2) return null;
  return candidates[0].id;
}
