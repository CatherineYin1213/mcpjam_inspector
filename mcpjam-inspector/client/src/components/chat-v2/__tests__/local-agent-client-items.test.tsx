import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Command, CommandList } from "@mcpjam/design-system/command";
import {
  LocalAgentCommandItems,
  type LocalAgentListEntry,
} from "../chat-input/local-agent-client-items";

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
