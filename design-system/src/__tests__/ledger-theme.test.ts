import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { contrast, parseBlock, splitSelectors } from "./theme-css";

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

const LEDGER = ':root[data-theme-preset="ledger"]:not(.dark)';
// MCPJam's own UI inside a host area gets the Ledger tokens back, unless the
// area is dark.
const CHROME = `${LEDGER} [data-mcpjam-chrome]:not(.dark, .dark *)`;
const LIGHT_HOST = `${LEDGER} .app-theme-scope:not(.dark, [data-mcpjam-chrome])`;
const PIXEL_LIGHT_HOST =
  ':root[data-theme-preset="pixel"]:not(.dark) .app-theme-scope:not(.dark, [data-mcpjam-chrome])';

const tokens = () => parseBlock(read("../themes/ledger.css"), LEDGER);

describe("Ledger theme preset", () => {
  it("only applies Ledger in light mode", () => {
    const css = read("../themes/ledger.css");
    for (const [selector] of css.matchAll(/^[^\s/*}@][^{]*(?=\{)/gm)) {
      for (const item of splitSelectors(selector)) {
        expect(item).toMatch(
          /^(:root\[data-theme-preset="ledger"\]:not\(\.dark\)|\.theme-preview-ledger$)/,
        );
      }
    }
  });

  it("paints the Settings card and MCPJam's own UI alike", () => {
    const css = read("../themes/ledger.css");
    for (const selector of [".theme-preview-ledger", CHROME]) {
      expect(parseBlock(css, selector), selector).toEqual(tokens());
    }
  });

  it("keeps shapes out of host areas, dark areas and the other skins' cards", () => {
    const css = read("../themes/ledger-shapes.css").replace(/\s+/g, " ");
    const limit = css.match(/ to \( ?(.*?) ?\) \{/)?.[1] ?? "";
    expect(splitSelectors(limit)).toEqual([
      ".app-theme-scope:not([data-mcpjam-chrome])",
      ".dark",
      ".theme-preview-light",
      ".theme-preview-pixel",
      ".theme-preview-graphite",
    ]);
  });

  it("stops the other skins at the Ledger card", () => {
    for (const file of ["pixel-shapes.css", "graphite-shapes.css"]) {
      const css = read(`../themes/${file}`).replace(/\s+/g, " ");
      const limit = css.match(/ to \( ?(.*?) ?\) \{/)?.[1] ?? "";
      expect(splitSelectors(limit), file).toContain(".theme-preview-ledger");
    }
  });

  it("uses the handbook values", () => {
    expect(tokens()).toMatchObject({
      "--sidebar": "#f6f6f9",
      "--background": "#fcfcfe",
      "--card": "#ffffff",
      "--muted": "#f7f7fa",
      "--chrome-control": "#ffffff",
      "--accent": "#efe9fd",
      "--accent-foreground": "#0f0f12",
      "--sidebar-accent": "#efe9fd",
      "--sidebar-accent-foreground": "#5b17d0",
      "--chrome-hover": "#ececf2",
      "--border": "#e5e5eb",
      "--divider": "#e5e5eb",
      "--input": "#dcdce4",
      "--foreground": "#0f0f12",
      "--secondary-foreground": "#34353b",
      "--muted-foreground": "#686a73",
      "--sidebar-foreground": "#3b3d46",
      "--primary": "#7624f5",
      "--primary-foreground": "#ffffff",
      "--ring": "#7624f5",
      "--radius": "8px",
      "--trace-waterfall-bar-prompt": "#d9cdfc",
      "--trace-waterfall-bar-llm": "#7624f5",
      "--trace-waterfall-bar-tool": "#0f0f12",
    });
    expect(tokens()["--font-sans"]).toMatch(/^"Manrope"/);
  });

  it("keeps small text at 4.5:1", () => {
    const l = tokens();
    const pairs: Array<[string, string]> = [
      ...[
        "--background",
        "--card",
        "--muted",
        "--secondary",
        "--accent",
        "--chrome-hover",
        "--sidebar",
      ].flatMap((surface): Array<[string, string]> => [
        ["--foreground", surface],
        ["--muted-foreground", surface],
      ]),
      ["--primary-foreground", "--primary"],
      ["--primary-strong", "--background"],
      ["--accent-foreground", "--accent"],
      ["--sidebar-foreground", "--sidebar"],
      ["--sidebar-foreground", "--chrome-hover"],
      ["--sidebar-accent-foreground", "--sidebar-accent"],
    ];
    for (const [text, surface] of pairs) {
      expect(
        contrast(l[text], l[surface]),
        `${text} on ${surface}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps status text at 4.5:1 on every surface it sits on", () => {
    const l = tokens();
    const shapes = read("../themes/ledger-shapes.css");
    for (const status of ["success", "warning", "destructive"]) {
      const [, color] =
        shapes.match(
          new RegExp(`\\.text-${status}\\b[^{]*\\{\\s*color: (#[0-9a-f]{6});`),
        ) ?? [];
      for (const surface of ["--background", "--card", "--muted", "--accent"]) {
        expect(
          contrast(color, l[surface]),
          `${status} on ${surface}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("gives host areas the same treatment as under Pixel", () => {
    const css = read("../themes/host-areas.css");
    expect(parseBlock(css, LIGHT_HOST)).toEqual(
      parseBlock(css, PIXEL_LIGHT_HOST),
    );
    const scope = parseBlock(read("../index.css"), ".app-theme-scope");
    const leaking = Object.keys(tokens()).filter((name) => !(name in scope));
    expect(Object.keys(parseBlock(css, LIGHT_HOST)).sort()).toEqual(
      leaking.sort(),
    );
  });

  it("lands the view tab rule on its bar's line whatever the bar's padding", () => {
    const css = read("../themes/ledger-shapes.css").replace(/\s+/g, " ");
    const tabs = '[data-slot="trace-view-tabs"][data-layout="fullWidth"]';
    expect(css).toContain(`:has(> ${tabs}) { padding-bottom: 0; }`);
    expect(css).toMatch(
      new RegExp(
        `${tabs.replace(/[[\]]/g, "\\$&")} {[^}]*margin-bottom: -1px;`,
      ),
    );
  });

  it("turns the active nav row's text purple past its important colour", () => {
    const css = read("../themes/ledger-shapes.css").replace(/\s+/g, " ");
    expect(css).toMatch(
      /\[data-sidebar="menu-button"\]\[data-active="true"\] \{[^}]*--foreground: var\(--sidebar-accent-foreground\);/,
    );
  });

  it("rounds the active compare pane slot to match Ledger panes unless dark", () => {
    const css = read("../themes/ledger-shapes.css").replace(/\s+/g, " ");
    expect(css).toMatch(
      /\[data-compare-pane-slot\]:not\(\s*:has\(> \[data-slot="compare-pane"\]:is\(\.dark, \.dark \*\)\)\s*\) \{[^}]*border-radius: 12px;/,
    );
  });
});
