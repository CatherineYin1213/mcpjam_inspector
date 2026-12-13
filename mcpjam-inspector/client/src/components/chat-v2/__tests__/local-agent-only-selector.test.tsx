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

function renderSelector(comparing = false, copilotInstalled: boolean | undefined = true) {
  const onCodex = vi.fn();
  const onClaude = vi.fn();
  const selector = (installed?: boolean) => (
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
        { id: "local:codex", label: "Codex", logoName: "Codex", installed: true, selected: comparing, onSelectedChange: onCodex },
        { id: "local:copilot", label: "Copilot", logoName: "Copilot CLI", installed, selected: false, onSelectedChange: vi.fn() },
        { id: "local:claude-code", label: "Claude Code", logoName: "Claude Code", installed: true, selected: comparing, onSelectedChange: onClaude },
      ]}
    />,
  );
  const { rerender } = render(selector(copilotInstalled));
  return { onCodex, onClaude, detect: (installed?: boolean) => rerender(selector(installed)) };
}

it("offers only the three local agents without simulated client creation", async () => {
  const user = userEvent.setup();
  const { onCodex } = renderSelector();
  await user.click(screen.getByTestId("client-selector-trigger"));
  for (const id of ["codex", "copilot", "claude-code"]) {
    expect(screen.getByTestId(`client-row-local-${id}`)).toHaveTextContent("This machine");
  }
  expect(screen.queryByText("MCPJam")).not.toBeInTheDocument();
  expect(screen.queryByText("ChatGPT")).not.toBeInTheDocument();
  expect(screen.queryByText("Cursor")).not.toBeInTheDocument();
  expect(screen.queryByTestId("client-add-host")).not.toBeInTheDocument();
  await user.click(screen.getByTestId("client-row-local-codex"));
  expect(onCodex).toHaveBeenCalledWith(true);
});

it("removes the focused chip with Enter even when another client is highlighted", async () => {
  const user = userEvent.setup();
  const { onCodex, onClaude } = renderSelector(true);
  await user.click(screen.getByTestId("client-selector-trigger"));
  await user.type(screen.getByPlaceholderText("Search clients"), "Codex");
  screen.getByRole("button", { name: "Remove Claude Code" }).focus();
  await user.keyboard("{Enter}");
  expect(onClaude).toHaveBeenCalledWith(false);
  expect(onCodex).not.toHaveBeenCalled();
});

it("clears installation guidance when searching for a different client", async () => {
  const user = userEvent.setup();
  renderSelector(false, false);
  await user.click(screen.getByTestId("client-selector-trigger"));
  await user.click(screen.getByTestId("client-row-local-copilot"));
  expect(screen.getByText(/Copilot isn't installed/)).toBeVisible();
  await user.type(screen.getByPlaceholderText("Search clients"), "Claude");
  expect(screen.queryByText(/Copilot isn't installed/)).toBeNull();
  expect(screen.getByTestId("client-row-local-claude-code")).toBeVisible();
});

it("clears checking guidance when client detection succeeds", async () => {
  const user = userEvent.setup();
  const { detect } = renderSelector();
  detect();
  await user.click(screen.getByTestId("client-selector-trigger"));
  await user.click(screen.getByTestId("client-row-local-copilot"));
  expect(screen.getByText(/Checking installed clients/)).toBeVisible();
  detect(true);
  expect(screen.queryByText(/Checking installed clients/)).toBeNull();
  expect(screen.getByTestId("client-row-local-copilot")).toHaveTextContent("This machine");
});
