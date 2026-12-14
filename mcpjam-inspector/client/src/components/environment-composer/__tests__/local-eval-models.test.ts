import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAvailableModelsFromOrgConfig } from "@/components/chat-v2/shared/model-helpers";
import { applyHarnessModelLocks } from "@/lib/harness-model-locks";
import { evalModelRows, pickedModelTarget } from "@/lib/org-keys-model-target";
import type { ModelDefinition } from "@/shared/types";
import { expandModelChoices } from "../environment-stack";

const config = vi.hoisted(() => ({ HOSTED_MODE: false }));
vi.mock("@/lib/config", () => config);

afterEach(() => {
  config.HOSTED_MODE = false;
});

const codex = { harnessId: "codex" };
const copilot = { harnessId: "copilot-cli" };
const terra = "openai/gpt-6.1-terra";
const sol = "openai/gpt-6.1-sol";
const luna = "openai/gpt-6.1-luna";
const hosted: ModelDefinition = {
  id: terra,
  name: "GPT-6.1 Terra",
  provider: "openai",
  hosted: true,
};

function expand(harness: { harnessId: string; runtimeVersion?: string }) {
  return expandModelChoices(
    {
      includeClientDefaults: false,
      explicitTargets: [terra, sol, luna].map((modelId) => ({ modelId })),
    },
    { clientId: harness.harnessId, harness, purpose: "eval" },
  );
}

describe("explicit local Evaluate models", () => {
  it("keeps the requested benchmark cells and skips unrelated pairs", () => {
    expect(expand(codex).cells.map((cell) => cell.modelId)).toEqual([
      terra,
      sol,
      luna,
    ]);
    expect(expand(copilot).cells).toEqual([{ modelId: terra }]);
    expect(expand(copilot).skipped.map((cell) => cell.modelId)).toEqual([
      sol,
      luna,
    ]);
    expect(expand({ ...codex, runtimeVersion: "0.163.1" }).cells).toEqual([
      { modelId: sol },
    ]);
    expect(expand({ ...copilot, runtimeVersion: "1.0.93" }).cells).toEqual([]);
  });

  it("offers Terra on a configured org OpenAI connection and preserves that connection", () => {
    const models = buildAvailableModelsFromOrgConfig(
      {
        providers: [
          {
            id: "org_openai",
            providerKey: "openai",
            enabled: true,
            hasSecret: true,
            policyEligibility: { eligible: true },
          },
        ],
        aiKeyPolicy: { requireOrgKeys: true, revision: 1 },
      },
      [],
    );
    const row = evalModelRows(models, [codex], true).find(
      (model) => model.id === "gpt-6.1-terra",
    );
    if (!row) throw new Error("Missing Terra on the OpenAI connection");
    expect(row.disabled).toBeFalsy();
    const target = pickedModelTarget(row, true);
    expect(pickedModelTarget(row, false, [codex])).toEqual(target);
    expect(pickedModelTarget(row, false)).toEqual({ modelId: "gpt-6.1-terra" });
    expect(target).toMatchObject({
      modelId: terra,
      selection: {
        source: "org",
        connectionRef: { kind: "orgProvider", id: "org_openai" },
      },
    });
    expect(
      expandModelChoices(
        { includeClientDefaults: false, explicitTargets: [target] },
        { harness: codex, purpose: "eval" },
      ).cells,
    ).toEqual([{ modelId: terra, modelSelection: target.selection }]);
  });

  it("distinguishes transport checks from missing models and preserves GPT-6 Luna", () => {
    const rows = evalModelRows(
      [hosted, { ...hosted, id: luna }, { ...hosted, id: "openai/gpt-6-luna" }],
      [codex],
      false,
    );
    expect(rows[0]?.warningReason).toMatch(/local Codex/);
    expect(rows[1]?.warningReason).toMatch(/blocked.*Codex/);
    expect(rows[2]?.warningReason).toBeUndefined();
    expect(evalModelRows([hosted], [copilot], false)[0]?.warningReason).toMatch(
      /Copilot CLI.*simulated API/,
    );
  });

  it("respects local key, org policy and existing credit locks", () => {
    const locked = {
      ...hosted,
      disabled: true,
      disabledReason: "Credits exhausted",
    };
    expect(evalModelRows([locked], [codex], false)).toEqual([locked]);
    expect(
      evalModelRows([{ ...hosted, hosted: false }], [codex], false)[0]
        ?.disabled,
    ).toBe(true);
    expect(evalModelRows([hosted], [codex], true)).toEqual([]);
  });

  it("keeps the normal rules in chat, swarms and hosted Evaluate", () => {
    for (const purpose of ["chat", "swarm"] as const) {
      expect(
        applyHarnessModelLocks([hosted], [codex], purpose)[0]?.disabled,
      ).toBe(true);
    }
    config.HOSTED_MODE = true;
    expect(expand(codex).cells).toEqual([{ modelId: sol }]);
    expect(expand(copilot).cells).toEqual([]);
    expect(evalModelRows([hosted], [codex], false)[0]?.disabled).toBe(true);
  });
});
