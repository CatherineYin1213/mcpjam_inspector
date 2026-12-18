import { beforeEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  sortByLaneOrder,
  useLocalAgentOrder,
  useLocalAgentOrderStore,
} from "../local-agent-order";

const lanes = ["local:codex", "local:copilot", "local:claude-code", "local:antigravity"];
const byId = (id: string) => id;

beforeEach(() => {
  localStorage.clear();
  useLocalAgentOrderStore.setState({ projects: {} });
});

describe("sortByLaneOrder", () => {
  it("puts the saved lanes first, in their order, then the rest as given", () => {
    expect(sortByLaneOrder(lanes, ["local:claude-code", "local:codex"], byId)).toEqual([
      "local:claude-code",
      "local:codex",
      "local:copilot",
      "local:antigravity",
    ]);
  });

  it("skips saved ids that are not among the items", () => {
    expect(
      sortByLaneOrder(["local:codex", "local:claude-code"], ["local:gone", "local:claude-code"], byId),
    ).toEqual(["local:claude-code", "local:codex"]);
  });

  it("keeps the given order when nothing is saved", () => {
    expect(sortByLaneOrder(lanes, [], byId)).toEqual(lanes);
  });
});

describe("useLocalAgentOrder", () => {
  it("keeps a separate order per project", () => {
    const first = renderHook(() => useLocalAgentOrder("p1"));
    act(() => first.result.current.setOrder(["local:claude-code", "local:codex"]));
    const other = renderHook(() => useLocalAgentOrder("p2"));
    expect(first.result.current.order).toEqual(["local:claude-code", "local:codex"]);
    expect(other.result.current.order).toEqual([]);
  });

  it("saves the order where a reload reads it", () => {
    const { result } = renderHook(() => useLocalAgentOrder("p1"));
    act(() => result.current.setOrder(["local:copilot"]));
    const saved = JSON.parse(localStorage.getItem("mcpjam-local-agent-order") ?? "{}");
    expect(saved.state.projects.p1).toEqual(["local:copilot"]);
  });
});
