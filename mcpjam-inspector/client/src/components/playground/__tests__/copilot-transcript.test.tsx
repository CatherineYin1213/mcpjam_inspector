import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { AgentTranscriptItem } from "@/lib/agent-sessions/agent-session-view";
import {
  CopilotTranscript,
  buildSvgPreviewFromDiff,
  collectSessionFileRefs,
  rewriteSessionFileLinks,
} from "../copilot-transcript";

const SAMPLE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><circle cx="60" cy="40" r="30" fill="#d9a46f"/></svg>';

describe("CopilotTranscript helpers", () => {
  it("builds a sandboxed data URL for .svg diffs and injects xmlns when missing", () => {
    const preview = buildSvgPreviewFromDiff({
      path: "/Users/test/.mcpjam/workspaces/abc/dog.svg",
      oldText: "",
      newText: '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
    });
    expect(preview).not.toBeNull();
    expect(preview?.filename).toBe("dog.svg");
    expect(preview?.dataUrl.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(
      true,
    );
    expect(decodeURIComponent(preview!.dataUrl)).toContain(
      'xmlns="http://www.w3.org/2000/svg"',
    );
  });

  it("ignores non-svg diffs, truncated diffs, and non-svg contents", () => {
    expect(
      buildSvgPreviewFromDiff({
        path: "notes.txt",
        oldText: "",
        newText: SAMPLE_SVG,
      }),
    ).toBeNull();
    expect(
      buildSvgPreviewFromDiff({
        path: "dog.svg",
        oldText: "",
        newText: SAMPLE_SVG,
        truncated: true,
      }),
    ).toBeNull();
    expect(
      buildSvgPreviewFromDiff({
        path: "dog.svg",
        oldText: "",
        newText: "not an svg",
      }),
    ).toBeNull();
  });

  it("rewrites only local links referencing files touched by session tools", () => {
    const items: AgentTranscriptItem[] = [
      {
        kind: "tool",
        key: "tool-1",
        toolCallId: "tc-1",
        title: "apply_patch",
        status: "completed",
        diffs: [
          {
            path: "/Users/test/.mcpjam/workspaces/abc/dog.svg",
            oldText: "",
            newText: SAMPLE_SVG,
          },
        ],
      },
    ];
    const refs = collectSessionFileRefs(items);

    expect(
      rewriteSessionFileLinks(
        "Created [dog.svg](dog.svg), an illustrated dog image.",
        refs,
      ),
    ).toBe("Created `dog.svg`, an illustrated dog image.");

    expect(
      rewriteSessionFileLinks(
        "Saved [dog.svg](file:///Users/test/.mcpjam/workspaces/abc/dog.svg).",
        refs,
      ),
    ).toBe("Saved `dog.svg`.");

    // Untrusted/dangerous or unrelated links stay untouched for Streamdown to block.
    expect(
      rewriteSessionFileLinks(
        "Ignore [x](javascript:alert(1)), [secret](file:///etc/passwd), and [docs](https://example.com).",
        refs,
      ),
    ).toBe(
      "Ignore [x](javascript:alert(1)), [secret](file:///etc/passwd), and [docs](https://example.com).",
    );

    // Inline code and fenced blocks are preserved.
    expect(
      rewriteSessionFileLinks(
        "Literal `[dog.svg](dog.svg)`\n```md\n[dog.svg](dog.svg)\n```",
        refs,
      ),
    ).toBe("Literal `[dog.svg](dog.svg)`\n```md\n[dog.svg](dog.svg)\n```");
  });
});

describe("CopilotTranscript component", () => {
  it("shows a working indicator while a turn is active and hides it when idle", () => {
    const items: AgentTranscriptItem[] = [
      { kind: "user", key: "u-1", text: "Create an image of a dog" },
    ];
    const { rerender } = render(
      <CopilotTranscript items={items} turnActive onDecide={vi.fn()} />,
    );
    expect(screen.getByTestId("copilot-working-indicator")).toHaveTextContent(
      "Copilot is working…",
    );

    rerender(
      <CopilotTranscript
        items={items}
        turnActive
        awaitingApproval
        onDecide={vi.fn()}
      />,
    );
    expect(screen.getByTestId("copilot-working-indicator")).toHaveTextContent(
      "Waiting for approval…",
    );

    rerender(
      <CopilotTranscript items={items} turnActive={false} onDecide={vi.fn()} />,
    );
    expect(screen.queryByTestId("copilot-working-indicator")).toBeNull();
  });

  it("renders inline SVG preview and removes [blocked] for created session files", () => {
    const items: AgentTranscriptItem[] = [
      { kind: "user", key: "u-1", text: "Create an image of a dog" },
      {
        kind: "tool",
        key: "tool-1",
        toolCallId: "tc-1",
        title: "apply_patch",
        status: "completed",
        diffs: [
          {
            path: "/Users/test/.mcpjam/workspaces/abc/dog.svg",
            oldText: "",
            newText: SAMPLE_SVG,
          },
        ],
      },
      {
        kind: "agent",
        key: "a-1",
        text: "Created [dog.svg](dog.svg), an illustrated dog image.",
      },
    ];

    const { container } = render(
      <CopilotTranscript items={items} onDecide={vi.fn()} />,
    );

    const preview = screen.getByTestId("copilot-svg-preview");
    const img = preview.querySelector("img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("alt")).toBe("dog.svg");
    expect(img?.getAttribute("src")).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);

    expect(container.textContent).toContain("Created dog.svg, an illustrated dog image.");
    expect(container.textContent).not.toContain("[blocked]");
  });
});
