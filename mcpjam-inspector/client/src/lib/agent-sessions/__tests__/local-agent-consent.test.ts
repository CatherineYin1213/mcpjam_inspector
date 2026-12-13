import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => {
  const value: { token: string | null; hosted: boolean } = {
    token: null,
    hosted: false,
  };
  return value;
});
const grant = vi.hoisted(() =>
  vi.fn(async () => {
    state.token = "consent-token";
    return true;
  }),
);
vi.mock("@/lib/config", () => ({
  get HOSTED_MODE() {
    return state.hosted;
  },
}));
vi.mock("@/lib/local-computer-consent", () => ({
  grantLocalComputerConsent: grant,
  loadStoredLocalComputerConsent: () =>
    state.token ? { token: state.token } : null,
}));
import { ensureLocalAgentConsent } from "../local-agent-consent";
beforeEach(() => {
  state.token = null;
  state.hosted = false;
  grant.mockClear();
});
it("authorizes one time when selected and reuses stored authorization", async () => {
  expect(await ensureLocalAgentConsent()).toBe("consent-token");
  expect(await ensureLocalAgentConsent()).toBe("consent-token");
  expect(grant).toHaveBeenCalledOnce();
});
it("shares the grant between clients selected together", async () => {
  const tokens = await Promise.all([
    ensureLocalAgentConsent(),
    ensureLocalAgentConsent(),
    ensureLocalAgentConsent(),
  ]);
  expect(tokens).toEqual(["consent-token", "consent-token", "consent-token"]);
  expect(grant).toHaveBeenCalledOnce();
});
it("never grants local access from hosted mode", async () => {
  state.hosted = true;
  expect(await ensureLocalAgentConsent()).toBeNull();
  expect(grant).not.toHaveBeenCalled();
});
it("reports a failed grant rather than proceeding without authorization", async () => {
  grant.mockResolvedValueOnce(false);
  await expect(ensureLocalAgentConsent()).rejects.toThrow("Couldn't authorize");
  expect(state.token).toBeNull();
});
