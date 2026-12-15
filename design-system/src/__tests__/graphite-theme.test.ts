import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { contrast, parseBlock, splitSelectors } from "./theme-css";

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

const GRAPHITE = ':root[data-theme-preset="graphite"].dark';
// `.dark` redeclares every Default dark token, so a dark element that is not a
// host area (the Playground's trace) gets Graphite back. The Dark card in
// Settings previews Default dark and stays out.
const DARK_PART = `${GRAPHITE} .dark:not(.app-theme-scope, .theme-preview-dark)`;
// MCPJam's own UI inside a host area, unless that area is light.
const CHROME = `${GRAPHITE} [data-mcpjam-chrome]:not( .app-theme-scope:not(.dark), .app-theme-scope:not(.dark) * )`;
const LIGHT_HOST = `${GRAPHITE} .app-theme-scope:not(.dark, [data-mcpjam-chrome])`;
const PIXEL_LIGHT_HOST =
  ':root[data-theme-preset="pixel"]:not(.dark) .app-theme-scope:not(.dark, [data-mcpjam-chrome])';

const tokens = () => parseBlock(read("../themes/graphite.css"), GRAPHITE);

describe("Graphite theme preset", () => {
  it("only applies Graphite in dark mode", () => {
    const css = read("../themes/graphite.css");
    for (const [selector] of css.matchAll(/^[^\s/*}][^{]*(?=\{)/gm)) {
      for (const item of splitSelectors(selector)) {
        expect(item).toMatch(
          /^(:root\[data-theme-preset="graphite"\]\.dark\b|\.theme-preview-graphite$)/,
        );
      }
    }
  });

  it("paints the Settings card, dark parts and MCPJam's own UI alike", () => {
    const css = read("../themes/graphite.css");
    for (const selector of [".theme-preview-graphite", DARK_PART, CHROME]) {
      expect(parseBlock(css, selector), selector).toEqual(tokens());
    }
  });

  it("keeps shapes out of host areas and the other skins' cards", () => {
    const css = read("../themes/graphite-shapes.css").replace(/\s+/g, " ");
    const limit = css.match(/ to \( ?(.*?) ?\) \{/)?.[1] ?? "";
    expect(splitSelectors(limit)).toEqual([
      ".app-theme-scope:not([data-mcpjam-chrome])",
      ".theme-preview-light",
      ".theme-preview-dark",
      ".theme-preview-pixel",
      ".theme-preview-ledger",
    ]);
  });

  it("uses the handbook values", () => {
    expect(tokens()).toMatchObject({
      "--sidebar": "#000000",
      "--background": "#070707",
      "--card": "#0c0c0c",
      "--muted": "#151515",
      "--chrome-control": "#121212",
      "--accent": "#222222",
      "--sidebar-accent": "#2a2a2a",
      "--chrome-hover": "#1c1c1c",
      "--border": "#1f1f1f",
      "--divider": "#1f1f1f",
      "--input": "#262626",
      "--foreground": "#f9f9f9",
      "--muted-foreground": "#8e8e8e",
      "--sidebar-foreground": "#9c9c9c",
      "--primary": "#f9f9f9",
      "--primary-foreground": "#070707",
      "--ring": "#3a3a3a",
      "--radius": "6px",
      "--trace-waterfall-bar-prompt": "#e5e5e5",
      "--trace-waterfall-bar-llm": "#3d3d3d",
      "--trace-waterfall-bar-tool": "#d97757",
    });
  });

  it("keeps small text at 4.5:1", () => {
    const g = tokens();
    const pairs: Array<[string, string]> = [
      ...[
        "--background",
        "--card",
        "--muted",
        "--accent",
        "--chrome-control",
        "--chrome-hover",
        "--popover",
      ].flatMap((surface): Array<[string, string]> => [
        ["--foreground", surface],
        ["--muted-foreground", surface],
      ]),
      ["--primary-foreground", "--primary"],
      ["--sidebar-foreground", "--sidebar"],
      ["--sidebar-foreground", "--chrome-hover"],
      ["--sidebar-accent-foreground", "--sidebar-accent"],
    ];
    for (const [text, surface] of pairs) {
      expect(
        contrast(g[text], g[surface]),
        `${text} on ${surface}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("gives a light host area the same reset as under Pixel", () => {
    const css = read("../themes/host-areas.css");
    expect(parseBlock(css, LIGHT_HOST)).toEqual(
      parseBlock(css, PIXEL_LIGHT_HOST),
    );
    // The reset covers every token Graphite sets that a host area's own block
    // leaves alone.
    const scope = parseBlock(read("../index.css"), ".app-theme-scope");
    const leaking = Object.keys(tokens()).filter((name) => !(name in scope));
    expect(Object.keys(parseBlock(css, LIGHT_HOST)).sort()).toEqual(
      leaking.sort(),
    );
  });

  it("lands the view tab rule on its bar's line whatever the bar's padding", () => {
    const css = read("../themes/graphite-shapes.css").replace(/\s+/g, " ");
    const tabs = '[data-slot="trace-view-tabs"][data-layout="fullWidth"]';
    expect(css).toContain(`:has(> ${tabs}) { padding-bottom: 0; }`);
    expect(css).toMatch(
      new RegExp(
        `${tabs.replace(/[[\]]/g, "\\$&")} {[^}]*margin-bottom: -1px;`,
      ),
    );
  });

  it("frames native compare panes without .dark and rounds the active pane slot", () => {
    const css = read("../themes/graphite-shapes.css").replace(/\s+/g, " ");
    expect(css).toContain(
      '[data-slot="compare-pane"]:is(.dark, :not(.app-theme-scope))',
    );
    expect(css).toMatch(
      /\[data-compare-pane-slot\]:not\(\s*:has\(> \[data-slot="compare-pane"\]\.app-theme-scope:not\(\.dark\)\)\s*\) \{[^}]*border-radius: 8px;/,
    );
  });
});
