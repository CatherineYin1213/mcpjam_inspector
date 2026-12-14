import {
  harnessDisplayName,
  harnessModelSupport,
  normalizeHarnessModelId,
  type HarnessModelSupportVerdict,
} from "./harness-model-support";

const localTrials = [
  // Local Codex app-server completed WorkBench 021 and 033 with native MCP
  // tools on Terra. This says nothing about the hosted broker or other CLIs.
  {
    harnessId: "codex",
    runtimeVersion: "0.163.0",
    modelId: "openai/gpt-6.1-terra",
    status: "tested",
  },
  {
    harnessId: "codex",
    runtimeVersion: "0.163.0",
    modelId: "openai/gpt-6.1-luna",
    status: "plan-only",
  },
  // Copilot CLI and SDK 1.0.11 sent Terra at medium reasoning, called a tool
  // and consumed its result against a local Responses fixture. The provider
  // still decides whether the configured connection has access to Terra.
  {
    harnessId: "copilot-cli",
    runtimeVersion: "1.0.92",
    modelId: "openai/gpt-6.1-terra",
    status: "transport-tested",
  },
] as const;

/** A trial can only refine the mirrored table's catch-all. Model-specific
 *  evidence always wins, including an explicit refusal. */
export function localEvalModelTrial(
  harnessId: string,
  runtimeVersion: string | null | undefined,
  modelId: string,
  verdict?: HarnessModelSupportVerdict,
): (typeof localTrials)[number]["status"] | undefined {
  const id = normalizeHarnessModelId(modelId);
  const trial = localTrials.find(
    (entry) =>
      entry.harnessId === harnessId &&
      entry.runtimeVersion === runtimeVersion &&
      entry.modelId === id,
  );
  if (!trial) return undefined;
  const support = verdict ?? harnessModelSupport(trial);
  return support.evidence?.familyPattern === ".*" ? trial.status : undefined;
}

export function localEvalTrialWarning(harnessId: string): string {
  return `You can plan this comparison. Runs are blocked until this model is verified for ${harnessDisplayName(harnessId)}.`;
}

export function localEvalSupportsMedium(
  harnessId: string, runtimeVersion: string | null | undefined, modelId: string,
) {
  const trial = localEvalModelTrial(harnessId, runtimeVersion, modelId);
  return trial === "tested" || trial === "transport-tested";
}

/** Apply the same decision at admission and at the point where a turn starts. */
export function localEvalModelSupport(
  adapter: {
    id: string;
    pinnedRuntimeVersion?: string | null;
    modelSupport(modelId: string): HarnessModelSupportVerdict;
  },
  modelId: string,
): HarnessModelSupportVerdict {
  const verdict = adapter.modelSupport(modelId);
  if (verdict.status === "supported") return verdict;
  const trial = localEvalModelTrial(adapter.id, adapter.pinnedRuntimeVersion, modelId, verdict);
  if (trial === "tested") return { status: "supported", reason: "Verified in local Codex." };
  if (trial === "transport-tested") return { status: "supported", reason: "Local Copilot CLI tool round trip verified with a simulated provider." };
  if (trial === "plan-only") return { status: "unknown", reason: localEvalTrialWarning(adapter.id) };
  return verdict;
}
