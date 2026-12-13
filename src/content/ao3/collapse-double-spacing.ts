/**
 * Collapse pervasive AO3 double-spacing in chapter HTML.
 *
 * Some works insert an empty paragraph (`<p>&nbsp;</p>`, `<p></p>`, lone `<br>`)
 * between nearly every real paragraph. When that pattern is chapter-wide,
 * drop those single blanks. Keep author scene breaks (`***`, `#`, `xxxxx`, `<hr>`)
 * and collapse a *run* of extra blanks to one extra gap. Leave poetry/pre/blockquote alone.
 */

const MIN_CONTENT_BLOCKS = 6;
const MIN_CONTENT_GAPS = 5;
const PERVASIVE_RATIO = 0.55;

const PROTECTED_TAGS = new Set(["PRE", "BLOCKQUOTE", "CODE", "OL", "UL", "TABLE"]);
const CONTAINER_TAGS = new Set(["DIV", "SECTION", "ARTICLE"]);

function visibleText(el: Element): string {
  return (el.textContent || "")
    .replace(/\u00a0/g, " ")
    .replace(/[\u200b\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isProtected(el: Element): boolean {
  return PROTECTED_TAGS.has(el.tagName);
}

function hasMeaningfulMedia(el: Element): boolean {
  return Boolean(el.querySelector("img, svg, video, iframe, audio, object"));
}

/** Empty / whitespace-only / nbsp-only / br-only block. */
export function isBlankSpacingElement(el: Element): boolean {
  if (el.tagName === "BR") return true;
  if (el.tagName === "HR") return false;
  if (isProtected(el)) return false;
  if (hasMeaningfulMedia(el)) return false;
  if (visibleText(el)) return false;
  for (const child of Array.from(el.querySelectorAll("*"))) {
    if (isProtected(child) || child.tagName === "HR" || hasMeaningfulMedia(child)) {
      return false;
    }
  }
  return true;
}

/** Author-intended separator, not a spacing nbsp. */
export function isSceneBreakElement(el: Element): boolean {
  if (el.tagName === "HR") return true;
  if (isProtected(el)) return false;
  const compact = visibleText(el).replace(/\s+/g, "");
  if (!compact) return false;
  return /^(?:x{3,}|\*{3,}|(?:\*){3,}|#{1,8}|[-–—.]{3,}|[※✦●•]{1,8})$/i.test(compact);
}

type Kind = "blank" | "break" | "content" | "protected";

function kindOf(el: Element): Kind {
  if (isProtected(el)) return "protected";
  if (isBlankSpacingElement(el)) return "blank";
  if (isSceneBreakElement(el)) return "break";
  return "content";
}

function makeGapPara(doc: Document): Element {
  const p = doc.createElement("p");
  p.innerHTML = "&nbsp;";
  return p;
}

function collapseDirectChildren(parent: Element, doc: Document): void {
  const children = Array.from(parent.children);
  if (children.length < MIN_CONTENT_BLOCKS) return;

  const kinds = children.map(kindOf);
  const contentish = kinds.filter((k) => k === "content" || k === "break" || k === "protected");
  if (contentish.length < MIN_CONTENT_BLOCKS) return;

  let contentGaps = 0;
  let singleBlankGaps = 0;
  for (let i = 0; i < children.length; i++) {
    const k = kinds[i];
    if (k !== "content" && k !== "protected") continue;
    let j = i + 1;
    let blanks = 0;
    let sawBreak = false;
    while (j < children.length && kinds[j] !== "content" && kinds[j] !== "protected") {
      if (kinds[j] === "blank") blanks += 1;
      if (kinds[j] === "break") sawBreak = true;
      j += 1;
    }
    if (j >= children.length) break;
    if (sawBreak) {
      i = j - 1;
      continue;
    }
    contentGaps += 1;
    if (blanks === 1) singleBlankGaps += 1;
    i = j - 1;
  }

  if (contentGaps < MIN_CONTENT_GAPS) return;
  if (singleBlankGaps / contentGaps < PERVASIVE_RATIO) return;

  const contentEls = children.filter((_, i) => kinds[i] === "content");
  if (contentEls.length >= 8) {
    const short = contentEls.filter((el) => visibleText(el).length < 48).length;
    if (short / contentEls.length >= 0.7) return;
  }

  const keep: Element[] = [];
  let pendingBlanks = 0;
  let pendingBreaks: Element[] = [];

  const flushGap = () => {
    if (pendingBreaks.length) {
      if (pendingBlanks >= 2) keep.push(makeGapPara(doc));
      keep.push(...pendingBreaks);
      pendingBreaks = [];
    } else if (pendingBlanks >= 2) {
      keep.push(makeGapPara(doc));
    }
    pendingBlanks = 0;
  };

  for (let i = 0; i < children.length; i++) {
    const el = children[i];
    const k = kinds[i];
    if (k === "blank") {
      pendingBlanks += 1;
      continue;
    }
    if (k === "break") {
      pendingBreaks.push(el);
      continue;
    }
    flushGap();
    keep.push(el);
  }
  flushGap();

  for (const el of children) {
    if (!keep.includes(el)) el.remove();
  }
  for (const el of keep) {
    parent.appendChild(el);
  }
}

function collapseBrRunsPervasive(parent: Element): void {
  const nodes = Array.from(parent.childNodes);
  const brCount = nodes.filter(
    (n) => n.nodeType === Node.ELEMENT_NODE && (n as Element).tagName === "BR",
  ).length;
  if (brCount < 8) return;

  let doubleRuns = 0;
  let brGroups = 0;
  let run = 0;
  const tally = () => {
    if (run >= 2) {
      brGroups += 1;
      if (run === 2) doubleRuns += 1;
    } else if (run === 1) {
      brGroups += 1;
    }
    run = 0;
  };
  for (const node of nodes) {
    const isBr = node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === "BR";
    if (isBr) run += 1;
    else tally();
  }
  tally();
  if (brGroups < MIN_CONTENT_GAPS) return;
  if (doubleRuns / brGroups < PERVASIVE_RATIO) return;

  run = 0;
  let runNodes: ChildNode[] = [];
  const extras: ChildNode[] = [];
  const collapseRun = () => {
    if (run >= 2) {
      const keepCount = run >= 3 ? 2 : 1;
      for (let i = keepCount; i < runNodes.length; i++) extras.push(runNodes[i]);
    }
    run = 0;
    runNodes = [];
  };
  for (const node of nodes) {
    const isBr = node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === "BR";
    if (isBr) {
      run += 1;
      runNodes.push(node);
    } else {
      collapseRun();
    }
  }
  collapseRun();
  for (const n of extras) n.remove();
}

function walk(el: Element, doc: Document): void {
  if (isProtected(el)) return;
  for (const child of Array.from(el.children)) {
    if (CONTAINER_TAGS.has(child.tagName) && !isBlankSpacingElement(child)) {
      walk(child, doc);
    }
  }
  collapseDirectChildren(el, doc);
  collapseBrRunsPervasive(el);
}

export function collapsePervasiveAo3DoubleSpacing(html: string): string {
  const trimmed = html.trim();
  if (!trimmed) return html;
  if (typeof DOMParser === "undefined") return html;

  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div id="ao3-collapse-root">${trimmed}</div>`, "text/html");
  const root = doc.getElementById("ao3-collapse-root");
  if (!root) return html;
  walk(root, doc);
  return root.innerHTML.trim();
}
