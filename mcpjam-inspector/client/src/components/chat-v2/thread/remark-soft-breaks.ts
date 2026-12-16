/** The slice of an mdast node this plugin reads and writes. */
type MarkdownNode = { type: string; value?: string; children?: MarkdownNode[] };

/**
 * Render every single newline inside prose as a line break, the way a coding
 * agent's own terminal shows its reply. CommonMark folds a lone newline into a
 * space, which runs an agent's line-per-item answers into one paragraph. Code
 * spans and blocks are separate node types, so their text is untouched.
 */
export function remarkSoftBreaks() {
  return (tree: MarkdownNode): void => {
    splitSoftBreaks(tree);
  };
}

function splitSoftBreaks(node: MarkdownNode): void {
  if (!node.children) return;
  node.children = node.children.flatMap((child): MarkdownNode[] => {
    if (child.type !== "text" || !child.value?.includes("\n")) {
      splitSoftBreaks(child);
      return [child];
    }
    return child.value.split("\n").flatMap((line, index) => {
      const text: MarkdownNode[] = line ? [{ type: "text", value: line }] : [];
      return index === 0 ? text : [{ type: "break" }, ...text];
    });
  });
}
