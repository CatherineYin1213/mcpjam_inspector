/**
 * The COLING demo covers four features, so its sidebar lists only those.
 *
 * On by default; `VITE_MCPJAM_DEMO_NAV=false` shows the full sidebar. It is a
 * build-time variable because this fork can't change MCPJam's PostHog flags.
 * It hides sidebar items and nothing else: hidden pages still open by URL.
 */
const DEMO_NAV_URLS: readonly string[] = [
  "/servers",
  "/playground",
  "/evaluate",
  "/swarms",
];

/** Drops every sidebar item outside the demo, unless the flag is `false`. */
export function limitToDemoNav<Section extends { items: { url: string }[] }>(
  sections: Section[],
): Section[] {
  if (import.meta.env.VITE_MCPJAM_DEMO_NAV === "false") return sections;
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => DEMO_NAV_URLS.includes(item.url)),
    }))
    .filter((section) => section.items.length > 0);
}
