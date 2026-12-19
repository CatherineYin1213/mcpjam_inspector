import { describe, expect, it } from "vitest";
import { localRunBlockedReason } from "../local-run-blocker";

describe("localRunBlockedReason", () => {
  it("asks for a prompt case before anything else", () => {
    expect(
      localRunBlockedReason({ runnableCasesCount: 0, selectedServerCount: 0 }),
    ).toBe("Add at least one prompt test case to run on local harnesses.");
  });

  it("blocks a launch that would give the local agents no MCP server", () => {
    expect(
      localRunBlockedReason({ runnableCasesCount: 2, selectedServerCount: 0 }),
    ).toBe("Pick at least one MCP server for the local agents.");
  });

  it("allows a launch with cases and a server", () => {
    expect(
      localRunBlockedReason({ runnableCasesCount: 1, selectedServerCount: 1 }),
    ).toBeNull();
  });
});
