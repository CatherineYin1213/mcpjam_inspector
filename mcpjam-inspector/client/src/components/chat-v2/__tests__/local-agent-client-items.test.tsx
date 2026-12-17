import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Command, CommandList } from "@mcpjam/design-system/command";
import {
  installCommandFromHint,
  LocalAgentCommandItems,
  type LocalAgentListEntry,
} from "../chat-input/local-agent-client-items";

const { copyToClipboard } = vi.hoisted(() => ({
  copyToClipboard: vi.fn(async (_text: string) => true),
}));
vi.mock("@/lib/clipboard", () => ({ copyToClipboard }));

function renderClient(overrides: Partial<LocalAgentListEntry>) {
  const onSelectedChange = vi.fn();
  render(
    <Command>
      <CommandList>
        <LocalAgentCommandItems
          search=""
          localAgents={[
            {
              id: "local:codex",
              label: "Codex",
              logoName: "Codex",
              selected: false,
              onSelectedChange,
              installed: true,
              installHint: "Install codex-acp",
              installUrl: "https://example.com/install",
              ...overrides,
            },
          ]}
          limitReached={false}
          requestPopoverStayOpen={vi.fn()}
        />
      </CommandList>
    </Command>,
  );
  return onSelectedChange;
}

it("selects an installed client", () => {
  const select = renderClient({});
  fireEvent.click(screen.getByTestId("client-row-local-codex"));
  expect(select).toHaveBeenCalledWith(true);
});

it("shows installation guidance instead of selecting a missing client", () => {
  const select = renderClient({ installed: false });
  expect(screen.getByText("Not installed")).toBeVisible();
  fireEvent.click(screen.getByTestId("client-row-local-codex"));
  expect(select).not.toHaveBeenCalled();
  expect(
    screen.getByRole("link", { name: /installation guide/ }),
  ).toHaveAttribute("href", "https://example.com/install");
  expect(screen.getByRole("status")).toHaveTextContent("Install codex-acp");
});

it("does not assume a client is installed before detection finishes", () => {
  const select = renderClient({ installed: undefined });
  fireEvent.click(screen.getByTestId("client-row-local-codex"));
  expect(select).not.toHaveBeenCalled();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Checking installed clients",
  );
});

it("puts the install command on its own line with a copy button", async () => {
  renderClient({
    installed: false,
    installHint: "npm install -g @agentclientprotocol/codex-acp",
  });
  fireEvent.click(screen.getByTestId("client-row-local-codex"));
  expect(screen.getByText("npm install -g @agentclientprotocol/codex-acp").tagName).toBe("CODE");
  fireEvent.click(screen.getByRole("button", { name: "Copy Codex install command" }));
  await waitFor(() =>
    expect(copyToClipboard).toHaveBeenCalledWith("npm install -g @agentclientprotocol/codex-acp"),
  );
});

it("takes the command out of a hint that wraps it in a sentence", () => {
  expect(installCommandFromHint("npm install -g opencode-ai")).toBe("npm install -g opencode-ai");
  expect(
    installCommandFromHint("Install the Cursor CLI (curl https://cursor.com/install -fsS | bash)"),
  ).toBe("curl https://cursor.com/install -fsS | bash");
});
