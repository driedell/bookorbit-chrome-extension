/** Strip scripts/styles/events and return a simple XHTML-ish body fragment. */
export function sanitizeHtmlToXhtml(html: string): string {
  if (typeof DOMParser !== "undefined") {
    return sanitizeWithDom(html);
  }
  return sanitizeWithRegex(html);
}

function sanitizeWithDom(html: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div id="root">${html}</div>`, "text/html");
  const root = doc.getElementById("root");
  if (!root) return "<p></p>";

  const forbidden = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "LINK", "META", "NOSCRIPT"]);
  const walk = (node: Node) => {
    const children = Array.from(node.childNodes);
    for (const child of children) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as Element;
        if (forbidden.has(el.tagName)) {
          el.remove();
          continue;
        }
        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase();
          if (name.startsWith("on") || name === "style") {
            el.removeAttribute(attr.name);
          }
        }
        walk(el);
      }
    }
  };
  walk(root);

  let out = root.innerHTML
    .replace(/&nbsp;/g, "&#160;")
    .replace(/\u00a0/g, "&#160;")
    .replace(/<br>/gi, "<br/>")
    .replace(/<hr>/gi, "<hr/>")
    .replace(/<(img|source|col|input)([^>]*?)(?<!\/)>/gi, "<$1$2/>");

  out = out.trim() || "<p></p>";
  return out;
}

function sanitizeWithRegex(html: string): string {
  let out = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/\son\w+="[^"]*"/gi, "")
    .replace(/\son\w+='[^']*'/gi, "")
    .replace(/\sstyle="[^"]*"/gi, "")
    .replace(/&nbsp;/g, "&#160;")
    .replace(/<br>/gi, "<br/>")
    .replace(/<hr>/gi, "<hr/>");
  out = out.trim() || "<p></p>";
  return out;
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function sanitizeFilename(name: string): string {
  return (
    name
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120) || "work"
  );
}
