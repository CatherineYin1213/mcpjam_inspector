import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EvalTargetMatrix } from "../../eval-target-matrix";
import { toLocalAgentEntries } from "../suite-local-harness-prefs";

vi.mock("../local-evals-api", () => ({
  fetchLocalEvalHostModels: vi.fn(async (cli: string) => ({
    cli,
    currentValue: "claude-sonnet-4.5",
    options: [
      { value: "claude-sonnet-4.5", name: "Claude Sonnet 4.5" },
      { value: "gpt-5", name: "GPT-5" },
    ],
  })),
}));

vi.mock("@/hooks/use-available-models", () => ({
  useAvailableModels: () => ({ availableModels: [], requireOrgKeys: false }),
}));

vi.mock("@/hooks/use-host-harness-targets", () => ({
  useHostHarnessTargets: () => ({}),
}));

vi.mock("@/hooks/useWebClientsEnabled", () => ({
  useWebClientsEnabled: () => false,
}));

vi.mock("@/components/hosts/CreateHostDialog", () => ({
  CreateHostDialog: () => null,
}));

describe("EvalTargetMatrix local clients", () => {
  it("renders selected local coding agents (Copilot, Codex) with live model selector and removal", async () => {
    const onToggle = vi.fn();
    const onModelChange = vi.fn();
    const localAgents = toLocalAgentEntries(
      [
        {
          id: "copilot",
          displayName: "GitHub Copilot",
          installed: true,
          installHint: "npm i -g @github/copilot",
        },
        {
          id: "codex",
          displayName: "Codex",
          installed: true,
          installHint: "npm i -g @openai/codex",
        },
      ],
      ["copilot"],
      onToggle,
    );

    render(
      <EvalTargetMatrix
        hostIds={[]}
        hosts={[]}
        localAgents={localAgents}
        localModelOverrides={{ copilot: "gpt-5" }}
        onLocalModelOverrideChange={onModelChange}
        modelSelection={undefined}
        availableModels={[]}
        maxTargets={4}
        projectId="proj_1"
        modelsEditable
        onHostsChange={() => {}}
        onModelSelectionChange={() => {}}
        onRemoveClient={() => {}}
      />,
    );

    expect(screen.getByTestId("create-suite-local-row-copilot")).toBeTruthy();
    expect(screen.getByText("Copilot")).toBeTruthy();
    expect(screen.getByText("This machine")).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByTestId("local-model-select-copilot")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove Copilot" }));
    expect(onToggle).toHaveBeenCalledWith("copilot", false);
  });
});
