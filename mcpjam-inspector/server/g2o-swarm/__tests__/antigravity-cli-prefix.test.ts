import { afterEach, describe, expect, it, vi } from "vitest";
import * as antigravityLocal from "../antigravity-local.js";
import { generateAuxiliaryText, modelFor } from "../llm.js";

const originalBaseUrl = process.env.G2O_SWARM_BASE_URL;
const originalApiKey = process.env.G2O_SWARM_API_KEY;

afterEach(() => {
  vi.restoreAllMocks();
  if (originalBaseUrl === undefined) delete process.env.G2O_SWARM_BASE_URL;
  else process.env.G2O_SWARM_BASE_URL = originalBaseUrl;
  if (originalApiKey === undefined) delete process.env.G2O_SWARM_API_KEY;
  else process.env.G2O_SWARM_API_KEY = originalApiKey;
});

describe("antigravity/ simulated-user prefix", () => {
  it("exports ANTIGRAVITY_CLI_PREFIX", () => {
    expect(antigravityLocal.ANTIGRAVITY_CLI_PREFIX).toBe("antigravity/");
  });

  it("routes antigravity/<model> through runAntigravityPrompt even when API keys are set", async () => {
    process.env.G2O_SWARM_BASE_URL = "https://example.invalid/v1";
    process.env.G2O_SWARM_API_KEY = "test-placeholder-key";

    const spy = vi.spyOn(antigravityLocal, "runAntigravityPrompt").mockResolvedValue({
      text: '{"action":"end","message":"Thanks!","selfReport":"satisfied"}',
      inputTokens: 120,
      outputTokens: 15,
    });

    const result = await generateAuxiliaryText({
      model: "antigravity/gemini-4-hydrogen",
      system: "Be concise.",
      prompt: "Say thanks.",
    });

    expect(spy).toHaveBeenCalledWith({
      model: "gemini-4-hydrogen",
      system: "Be concise.",
      prompt: "Say thanks.",
      effort: "low",
    });
    expect(result).toEqual({
      text: '{"action":"end","message":"Thanks!","selfReport":"satisfied"}',
      inputTokens: 120,
      outputTokens: 15,
    });
  });

  it("rejects an empty model id after antigravity/", async () => {
    await expect(
      generateAuxiliaryText({
        model: "antigravity/   ",
        system: "sys",
        prompt: "hi",
      }),
    ).rejects.toThrow("Antigravity CLI model id is empty.");
  });

  it("rejects antigravity/ models in direct API modelFor()", () => {
    expect(() => modelFor("antigravity/gemini-4-neon")).toThrow(
      "An antigravity/ model can play the simulated user, not the direct API agent or judge.",
    );
  });
});
