import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { JsonHighlighter } from "../json-highlighter";
import { JsonTreeView } from "../json-tree-view";

const value = { tool: "create_view", count: 2, ready: true, last: null };
const content = JSON.stringify(value, null, 2);

/** Each comma with a copy button between it and its value. */
function detachedCommas(container: HTMLElement) {
  return [...container.querySelectorAll(".json-punctuation")].filter(
    (node) => node.textContent === "," && node.previousElementSibling?.querySelector("button"),
  );
}

describe("comma after a JSON value", () => {
  it.each([undefined, 5])("touches the value in the text view (strings cut at %s)", (limit) => {
    const { container } = render(<JsonHighlighter content={content} collapseStringsAfterLength={limit} />);
    expect(detachedCommas(container)).toHaveLength(0);
    if (limit === undefined) expect(container.textContent).toBe(content);
  });

  it.each([undefined, 5])("touches the value in the tree view (strings cut at %s)", (limit) => {
    const { container } = render(<JsonTreeView value={value} collapseStringsAfterLength={limit} />);
    expect(detachedCommas(container)).toHaveLength(0);
    expect(container.textContent?.match(/,/g)).toHaveLength(3);
  });
});
