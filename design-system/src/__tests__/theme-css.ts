/* Reads the skins' token blocks out of their stylesheets for the theme tests. */

/** Splits a selector list on its top-level commas, not those inside `:not()`. */
export function splitSelectors(list: string): string[] {
  const items: string[] = [];
  let depth = 0;
  let item = "";
  for (const char of list) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      items.push(item);
      item = "";
    } else {
      item += char;
    }
  }
  return [...items, item].map((text) => text.replace(/\s+/g, " ").trim());
}

/**
 * The custom properties declared in the first rule whose selector list has
 * `selector` as one of its items (the Default light tokens live under
 * `.theme-preview-light, :root`).
 */
export function parseBlock(
  css: string,
  selector: string,
): Record<string, string> {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const blocks = source.matchAll(/([^{}]+)\{([^{}]*)\}/g);
  for (const [, rawSelector, body] of blocks) {
    if (!splitSelectors(rawSelector).includes(selector)) continue;
    const vars: Record<string, string> = {};
    for (const [, name, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      vars[name] = value.replace(/\s+/g, " ").trim();
    }
    return vars;
  }
  throw new Error(`No block for selector ${selector}`);
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map(
    (i) => parseInt(hex.slice(i, i + 2), 16) / 255,
  );
  const [r, g, b] = channels.map((c) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
