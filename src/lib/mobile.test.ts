/**
 * P1-T10 — mobile preview guard rails.
 *
 * The P1 DoD is validated on a phone-sized preview, so the layout must not
 * depend on a wide viewport. Playwright/browser binaries are not available in
 * this sandbox, so instead of screenshotting we assert the invariants that
 * actually cause a mobile preview to break:
 *
 *   1. the root layout is RTL Persian with a device-width viewport;
 *   2. no stylesheet pins a fixed width that overflows a 360 px phone;
 *   3. the dashboard stacks on a narrow screen instead of sitting in columns.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const SRC = join(process.cwd(), "src");

/** The narrowest phone width we promise to support. */
const MIN_VIEWPORT_PX = 360;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const CSS_FILES = walk(SRC).filter((f) => f.endsWith(".css"));
const layoutSource = readFileSync(join(SRC, "app", "layout.tsx"), "utf8");
const homeCss = readFileSync(join(SRC, "components", "home", "home.module.css"), "utf8");

describe("mobile preview — document shell", () => {
  it("the root layout is a right-to-left Persian document", () => {
    expect(layoutSource).toContain('lang="fa"');
    expect(layoutSource).toContain('dir="rtl"');
  });

  it("the root layout asks the browser for a device-width viewport", () => {
    expect(layoutSource).toContain('width: "device-width"');
    expect(layoutSource).toContain("initialScale: 1");
  });

  it("the shell leaves room for the fixed bottom navigation", () => {
    // The bottom tab bar is fixed, so the page must pad itself.
    expect(layoutSource).toContain("app-shell");
  });
});

describe("mobile preview — no fixed-width overflow", () => {
  it("the project actually has stylesheets to check", () => {
    expect(CSS_FILES.length).toBeGreaterThan(0);
  });

  it("no stylesheet pins a width wider than a 360 px phone", () => {
    const offenders: string[] = [];
    for (const file of CSS_FILES) {
      const css = readFileSync(file, "utf8");
      // `max-width` is safe (it caps the element); a bare `width` is not.
      const matches = css.matchAll(/(^|[;{\s])width:\s*(\d+)px\b/g);
      for (const m of matches) {
        const width = Number(m[2]);
        // `100%` and `auto` are fine; a bare pixel width larger than the
        // narrowest supported phone would force a horizontal scrollbar.
        if (width > MIN_VIEWPORT_PX) {
          offenders.push(`${file.replace(`${process.cwd()}/`, "")}: width ${width}px`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("no stylesheet uses a min-width wider than the narrowest phone", () => {
    const offenders: string[] = [];
    for (const file of CSS_FILES) {
      const css = readFileSync(file, "utf8");
      for (const m of css.matchAll(/min-width:\s*(\d+)px\b/g)) {
        const width = Number(m[1]);
        if (width > MIN_VIEWPORT_PX) {
          offenders.push(`${file.replace(`${process.cwd()}/`, "")}: min-width ${width}px`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("mobile preview — the dashboard stacks", () => {
  it("the dashboard is a single vertical column by default", () => {
    const wrap = homeCss.match(/\.wrap\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(wrap).toMatch(/flex-direction:\s*column/);
  });

  it("the ring row wraps instead of overflowing a narrow screen", () => {
    const ringRow = homeCss.match(/\.ringRow\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(ringRow).toMatch(/flex-wrap:\s*wrap/);
  });

  it("the macro row uses a fluid 3-column grid", () => {
    const macroRow = homeCss.match(/\.macroRow\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(macroRow).toMatch(/grid-template-columns:\s*repeat\(3,\s*1fr\)/);
  });

  it("the water log list can scroll instead of pushing the page down", () => {
    expect(homeCss).toMatch(/\.waterList\s*\{[^}]*overflow-y:\s*auto/);
  });
});
