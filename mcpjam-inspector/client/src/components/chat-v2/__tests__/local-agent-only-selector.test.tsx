import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ClientSelector } from "../chat-input/client-selector";

vi.mock("@/components/hosts/CreateHostDialog", () => ({
  CreateHostDialog: () => null,
}));
vi.mock("@/hooks/useWebClientsEnabled", () => ({
  useWebClientsEnabled: () => false,
}));

it("offers only the three local agents without simulated client creation", async () => {
  const onSelect = vi.fn();
  const user = userEvent.setup();
  render(
    <ClientSelector
      hosts={[]}
      projectId="local-project"
      cloudProjectId={null}
      currentHostId={null}
      selectedHostIds={[]}
      onHostChange={vi.fn()}
      onSelectedHostIdsChange={vi.fn()}
      onMultiHostEnabledChange={vi.fn()}
      onPromoteLead={vi.fn()}
      enableMultiHost
      localAgentsOnly
      localAgents={[
        { id: "local:codex", label: "Codex", logoName: "Codex", installed: true, selected: false, onSelectedChange: onSelect },
        { id: "local:copilot", label: "Copilot", logoName: "Copilot CLI", installed: true, selected: false, onSelectedChange: vi.fn() },
        { id: "local:claude-code", label: "Claude Code", logoName: "Claude Code", installed: true, selected: false, onSelectedChange: vi.fn() },
      ]}
    />,
  );
  await user.click(screen.getByTestId("client-selector-trigger"));
  for (const id of ["codex", "copilot", "claude-code"]) {
    expect(screen.getByTestId(`client-row-local-${id}`)).toHaveTextContent("This machine");
  }
  expect(screen.queryByText("MCPJam")).not.toBeInTheDocument();
  expect(screen.queryByText("ChatGPT")).not.toBeInTheDocument();
  expect(screen.queryByText("Cursor")).not.toBeInTheDocument();
  expect(screen.queryByTestId("client-add-host")).not.toBeInTheDocument();
  await user.click(screen.getByTestId("client-row-local-codex"));
  expect(onSelect).toHaveBeenCalledWith(true);
});
