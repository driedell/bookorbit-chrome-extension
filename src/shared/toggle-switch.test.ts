import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

const sharedCss = readFileSync(join(here, "toggle-switch.css"), "utf8");
const optionsHtml = readFileSync(join(root, "options/index.html"), "utf8");
const popupHtml = readFileSync(join(root, "popup/index.html"), "utf8");
const optionsCss = readFileSync(join(root, "options/options.css"), "utf8");
const popupCss = readFileSync(join(root, "popup/popup.css"), "utf8");

describe("BookOrbit style B toggle switch", () => {
  it("defines off (light fill + gray ring + gray thumb) and on (teal + white thumb)", () => {
    expect(sharedCss).toContain("--bo-toggle-off-fill");
    expect(sharedCss).toContain("--bo-toggle-off-ring");
    expect(sharedCss).toContain("--bo-toggle-off-thumb");
    expect(sharedCss).toContain("--bo-toggle-on-fill: #00bfa5");
    expect(sharedCss).toContain("--bo-toggle-on-thumb: #ffffff");
    expect(sharedCss).toContain(".bo-toggle__input:checked + .bo-toggle__ui");
  });

  it("is imported by Options and popup stylesheets", () => {
    expect(optionsCss).toContain('@import "../shared/toggle-switch.css"');
    expect(popupCss).toContain('@import "../shared/toggle-switch.css"');
  });

  it("uses shared toggle markup in Options Watch / Auto-pull defaults", () => {
    expect(optionsHtml).toMatch(
      /id="defaultWatch"[\s\S]*?class="bo-toggle__input"/,
    );
    expect(optionsHtml).toMatch(
      /id="defaultAutoPull"[\s\S]*?class="bo-toggle__input"/,
    );
    expect(optionsHtml).toContain('class="bo-toggle-row"');
    expect(optionsHtml).toContain("Watch for updates");
    expect(optionsHtml).toContain("Automatically pull updates");
  });

  it("uses shared toggle markup in popup per-Send prefs", () => {
    expect(popupHtml).toMatch(
      /id="watch-updates"[\s\S]*?class="bo-toggle__input"/,
    );
    expect(popupHtml).toMatch(
      /id="auto-pull-updates"[\s\S]*?class="bo-toggle__input"/,
    );
    expect(popupHtml).toContain('class="bo-toggle-row"');
  });
});
