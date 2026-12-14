import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkCodex } from "../codex.js";

const client = vi.hoisted(() => ({
  request: vi.fn(),
  notify: vi.fn(),
  kill: vi.fn(),
  exited: new Promise<never>(() => {}),
}));
vi.mock(
  "../../utils/harness/codex-appserver/bridge/app-server-client.js",
  () => ({
    spawnAppServerClient: () => client,
    AppServerExitedError: class extends Error {},
  }),
);

const signal = new AbortController().signal;
const terra = "gpt-6.1-terra";
function page(model: string, reasoningEffort: string) {
  return {
    data: [{ model, supportedReasoningEfforts: [{ reasoningEffort }] }],
  };
}

describe("G2O Codex preflight", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    client.request.mockReset().mockResolvedValueOnce({});
  });

  it("checks the signed-in account before requesting models", async () => {
    client.request.mockResolvedValueOnce({ account: null });
    await expect(checkCodex(terra, signal)).rejects.toThrow("codex login");
    expect(client.request).toHaveBeenCalledTimes(2);
    expect(client.kill).toHaveBeenCalledOnce();
  });

  it("looks for an exact model match across pages", async () => {
    client.request
      .mockResolvedValueOnce({ account: {} })
      .mockResolvedValueOnce({
        ...page("gpt-6-luna", "medium"),
        nextCursor: "next",
      })
      .mockResolvedValueOnce(page(terra, "medium"));
    await checkCodex(terra, signal);
    expect(client.request).toHaveBeenLastCalledWith("model/list", {
      cursor: "next",
    });
    expect(client.kill).toHaveBeenCalledOnce();
  });

  it("does not silently substitute GPT-6 Luna for GPT-6.1 Luna", async () => {
    client.request
      .mockResolvedValueOnce({ account: {} })
      .mockResolvedValueOnce(page("gpt-6-luna", "medium"));
    await expect(checkCodex("gpt-6.1-luna", signal)).rejects.toThrow(
      "does not list",
    );
  });

  it("refuses a model that would change the requested reasoning effort", async () => {
    client.request
      .mockResolvedValueOnce({ account: {} })
      .mockResolvedValueOnce(page(terra, "high"));
    await expect(checkCodex(terra, signal)).rejects.toThrow("medium reasoning");
  });

  it("shuts down a stuck CLI on stop", async () => {
    const controller = new AbortController();
    client.request.mockReset().mockReturnValue(new Promise<never>(() => {}));
    const pending = checkCodex(terra, controller.signal);
    controller.abort(new Error("Stopped"));
    await expect(pending).rejects.toThrow("Stopped");
    expect(client.kill).toHaveBeenCalledOnce();
  });
});
