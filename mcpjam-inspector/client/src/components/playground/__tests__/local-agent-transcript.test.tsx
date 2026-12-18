import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { AgentTranscriptItem } from "@/lib/agent-sessions/agent-session-view";

vi.mock("@/components/chat-v2/thread/widget-replay", () => ({
  WidgetReplay: ({
    serverId,
    toolName,
    toolCallId,
    toolState,
    toolInput,
    toolOutput,
  }: {
    serverId?: string;
    toolName: string;
    toolCallId?: string;
    toolState?: string;
    toolInput?: Record<string, unknown> | null;
    toolOutput?: unknown;
  }) => (
    <div
      data-testid="mock-widget-replay"
      data-server-id={serverId}
      data-tool-name={toolName}
      data-tool-call-id={toolCallId}
      data-tool-state={toolState}
      data-has-input={String(Boolean(toolInput))}
      data-has-output={String(Boolean(toolOutput))}
    />
  ),
}));

import {
  LocalAgentTranscript,
  buildSvgPreviewFromDiff,
  collectSessionFileRefs,
  rewriteSessionFileLinks,
} from "../local-agent-transcript";
import {
  normalizeLocalAgentToolInput,
  normalizeLocalAgentToolOutput,
  resolveLocalAgentMcpAppTool,
} from "../local-agent-mcp-app";

const SAMPLE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><circle cx="60" cy="40" r="30" fill="#d9a46f"/></svg>';

describe("LocalAgentTranscript helpers", () => {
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

describe("LocalAgentTranscript component", () => {
  it("keeps each line of an agent reply on its own line", () => {
    const { container } = render(
      <LocalAgentTranscript
        items={[
          {
            kind: "agent",
            key: "a-1",
            text: "apple\nbanana\n`x\ny`\n\n```\none\ntwo\n```",
          },
        ]}
        onDecide={vi.fn()}
      />,
    );
    const paragraph = container.querySelector("p");
    expect(paragraph?.querySelectorAll("br")).toHaveLength(2);
    expect(paragraph?.textContent).toBe("apple\nbanana\nx y");
    expect(container.querySelector("pre")?.querySelector("br")).toBeNull();
  });

  it("shows distinct text and structured output without repeating identical text", () => {
    const tool = {
      kind: "tool",
      key: "1",
      toolCallId: "tc-1",
      title: "Count issues",
      output: "Complete",
    } as const;
    const { rerender } = render(
      <LocalAgentTranscript
        items={[{ ...tool, rawOutput: { count: 0 } }]}
        onDecide={vi.fn()}
      />,
    );
    expect(screen.getByText("Complete")).toBeInTheDocument();
    expect(screen.getByText(/"count": 0/)).toBeInTheDocument();
    rerender(
      <LocalAgentTranscript
        items={[{ ...tool, rawOutput: "Complete" }]}
        onDecide={vi.fn()}
      />,
    );
    expect(screen.getAllByText(/Complete/)).toHaveLength(1);
  });

  it("shows a prompt with its time and a copy button, as a hosted chat does", () => {
    const at = Date.UTC(2026, 11, 17, 21, 32);
    render(
      <LocalAgentTranscript
        items={[{ kind: "user", key: "u-1", text: "draw a dog", at }]}
        onDecide={vi.fn()}
      />,
    );
    expect(screen.getByText("draw a dog")).toBeVisible();
    expect(screen.getByRole("time")).toHaveAttribute("datetime", new Date(at).toISOString());
    expect(screen.getByRole("button", { name: "Copy message" })).toBeInTheDocument();
  });

  it("shows a working indicator while a turn is active and hides it when idle", () => {
    const items: AgentTranscriptItem[] = [
      { kind: "user", key: "u-1", text: "Create an image of a dog", at: 1_000 },
    ];
    const { rerender } = render(
      <LocalAgentTranscript items={items} turnActive onDecide={vi.fn()} />,
    );
    expect(screen.getByTestId("copilot-working-indicator")).toHaveTextContent(
      "Copilot is working…",
    );

    rerender(
      <LocalAgentTranscript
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
      <LocalAgentTranscript items={items} turnActive={false} onDecide={vi.fn()} />,
    );
    expect(screen.queryByTestId("copilot-working-indicator")).toBeNull();
  });

  it("renders inline SVG preview and removes [blocked] for created session files", () => {
    const items: AgentTranscriptItem[] = [
      { kind: "user", key: "u-1", text: "Create an image of a dog", at: 1_000 },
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
      <LocalAgentTranscript items={items} onDecide={vi.fn()} />,
    );

    const preview = screen.getByTestId("copilot-svg-preview");
    const img = preview.querySelector("img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("alt")).toBe("dog.svg");
    expect(img?.getAttribute("src")).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);

    expect(container.textContent).toContain("Created dog.svg, an illustrated dog image.");
    expect(container.textContent).not.toContain("[blocked]");
  });

  it("resolves Copilot ACP MCP App tool names and renders WidgetReplay", () => {
    const toolsMetadata = {
      create_view: {
        ui: { resourceUri: "ui://excalidraw/mcp-app.html" },
      },
      add: { description: "non-ui tool" },
    };
    const toolServerMap = {
      create_view: "Excalidraw (App)",
      add: "mcp-check-fixture",
    };

    const resolved = resolveLocalAgentMcpAppTool(
      "Excalidraw--App--create_view",
      toolsMetadata,
      toolServerMap,
    );
    expect(resolved).toEqual({
      toolName: "create_view",
      serverId: "Excalidraw (App)",
      toolMetadata: toolsMetadata.create_view,
    });
    expect(
      resolveLocalAgentMcpAppTool(
        "mcp-check-fixture-add",
        toolsMetadata,
        toolServerMap,
      ),
    ).toBeNull();

    const toolItem: Extract<AgentTranscriptItem, { kind: "tool" }> = {
      kind: "tool",
      key: "tool-excalidraw",
      toolCallId: "call_123",
      title: "Excalidraw--App--create_view",
      status: "completed",
      rawInput: { elements: '[{"type":"ellipse","id":"dog"}]' },
      output: 'Diagram displayed!\n{"checkpointId":"cp-1"}',
      rawOutput: { truncated: true, preview: "..." },
    };

    expect(normalizeLocalAgentToolInput(toolItem.rawInput)).toEqual({
      elements: '[{"type":"ellipse","id":"dog"}]',
    });
    expect(normalizeLocalAgentToolOutput(toolItem)).toEqual({
      content: [{ type: "text", text: 'Diagram displayed!\n{"checkpointId":"cp-1"}' }],
      structuredContent: { checkpointId: "cp-1" },
    });

    render(
      <LocalAgentTranscript
        items={[toolItem]}
        toolsMetadata={toolsMetadata}
        toolServerMap={toolServerMap}
        onDecide={vi.fn()}
      />,
    );

    const widget = screen.getByTestId("mock-widget-replay");
    expect(widget.getAttribute("data-server-id")).toBe("Excalidraw (App)");
    expect(widget.getAttribute("data-tool-name")).toBe("create_view");
    expect(widget.getAttribute("data-tool-call-id")).toBe("call_123");
    expect(widget.getAttribute("data-tool-state")).toBe("output-available");
    expect(widget.getAttribute("data-has-input")).toBe("true");
    expect(widget.getAttribute("data-has-output")).toBe("true");
  });

  it("renders base64 image previews and download links returned by tool calls", () => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const toolItem: Extract<AgentTranscriptItem, { kind: "tool" }> = {
      kind: "tool",
      key: "tool-image",
      toolCallId: "img_1",
      title: "image_generation",
      status: "completed",
      images: [{ mimeType: "image/png", data: png }],
    };

    render(<LocalAgentTranscript items={[toolItem]} onDecide={vi.fn()} />);

    const img = screen.getByRole("img", { name: /Image returned by/i });
    expect(img).toHaveAttribute("src", `data:image/png;base64,${png}`);
    expect(screen.getByRole("link", { name: "Download image" })).toHaveAttribute(
      "href",
      `data:image/png;base64,${png}`,
    );
  });
});
