import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { BuiltinDemoServersSection } from "../BuiltinDemoServersSection";
import { BUILTIN_DEMO_MCP_SERVERS } from "@/lib/builtin-demo-servers";
import type { ServerWithName } from "@/hooks/use-app-state";

function makeServer(name: string, url: string): ServerWithName {
  return {
    name,
    config: { url: new URL(url) },
    lastConnectionTime: new Date(),
    connectionStatus: "connected",
    retryCount: 0,
    enabled: true,
  };
}

describe("BuiltinDemoServersSection", () => {
  const noAuthPresets = BUILTIN_DEMO_MCP_SERVERS.filter(
    (p) => p.auth === "none",
  );
  const oauthPresets = BUILTIN_DEMO_MCP_SERVERS.filter(
    (p) => p.auth === "oauth",
  );

  it("shows no-sign-in presets by default and connects on click", () => {
    const onConnect = vi.fn();
    render(
      <BuiltinDemoServersSection workspaceServers={{}} onConnect={onConnect} />,
    );

    for (const preset of noAuthPresets) {
      expect(
        screen.getByTestId(`builtin-demo-server-${preset.id}`),
      ).toBeInTheDocument();
    }
    expect(
      screen.queryByTestId(`builtin-demo-server-${oauthPresets[0].id}`),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("builtin-demo-connect-context7"));
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(onConnect).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Context7",
        type: "http",
        url: "https://mcp.context7.com/mcp",
        useOAuth: false,
      }),
    );
  });

  it("hides OAuth presets and the auth filter when canUseOAuth is false", () => {
    render(
      <BuiltinDemoServersSection
        workspaceServers={{}}
        onConnect={vi.fn()}
        canUseOAuth={false}
      />,
    );

    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("builtin-demo-tab-none"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("builtin-demo-tab-oauth"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId(`builtin-demo-server-${noAuthPresets[0].id}`),
    ).toBeInTheDocument();
  });

  it("switches to the OAuth tab and connects with useOAuth enabled", () => {
    const onConnect = vi.fn();
    render(
      <BuiltinDemoServersSection workspaceServers={{}} onConnect={onConnect} />,
    );

    fireEvent.click(screen.getByTestId("builtin-demo-tab-oauth"));

    for (const preset of oauthPresets) {
      expect(
        screen.getByTestId(`builtin-demo-server-${preset.id}`),
      ).toBeInTheDocument();
    }
    expect(
      screen.queryByTestId("builtin-demo-server-excalidraw"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("builtin-demo-connect-linear"));
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(onConnect).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Linear",
        type: "http",
        url: "https://mcp.linear.app/mcp",
        useOAuth: true,
      }),
    );
  });

  it("hides presets already configured by name or normalized URL", () => {
    const workspaceServers: Record<string, ServerWithName> = {
      PubMed: makeServer("PubMed", "https://pubmed.mcp.claude.com/mcp"),
      "My Custom Exa": makeServer("My Custom Exa", "https://mcp.exa.ai/mcp/"),
    };

    render(
      <BuiltinDemoServersSection
        workspaceServers={workspaceServers}
        onConnect={vi.fn()}
      />,
    );

    expect(
      screen.queryByTestId("builtin-demo-server-pubmed"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("builtin-demo-server-exa"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId("builtin-demo-server-excalidraw"),
    ).toBeInTheDocument();
  });

  it("falls back to OAuth presets when all no-sign-in presets are configured", () => {
    const workspaceServers: Record<string, ServerWithName> = {};
    for (const preset of noAuthPresets) {
      workspaceServers[preset.config.name] = makeServer(
        preset.config.name,
        preset.config.url ?? "https://example.com/mcp",
      );
    }

    render(
      <BuiltinDemoServersSection
        workspaceServers={workspaceServers}
        onConnect={vi.fn()}
      />,
    );

    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(
      screen.getByTestId("builtin-demo-server-linear"),
    ).toBeInTheDocument();
  });

  it("renders nothing when all presets are already configured", () => {
    const workspaceServers: Record<string, ServerWithName> = {};
    for (const preset of BUILTIN_DEMO_MCP_SERVERS) {
      workspaceServers[preset.config.name] = makeServer(
        preset.config.name,
        preset.config.url ?? "https://example.com/mcp",
      );
    }

    const { container } = render(
      <BuiltinDemoServersSection
        workspaceServers={workspaceServers}
        onConnect={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("starts collapsed when minimized and expands on toggle", () => {
    render(
      <BuiltinDemoServersSection
        workspaceServers={{}}
        onConnect={vi.fn()}
        minimized
      />,
    );

    expect(
      screen.queryByTestId("builtin-demo-server-excalidraw"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("builtin-demo-servers-toggle"));

    expect(
      screen.getByTestId("builtin-demo-server-excalidraw"),
    ).toBeInTheDocument();
  });
});
