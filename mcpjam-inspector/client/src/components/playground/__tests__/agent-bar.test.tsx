import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AgentBar, type AgentBarEntry } from "../agent-bar";

function entry(id: string, label: string, on: boolean): AgentBarEntry {
  return { id, label, logoSrc: null, on, status: "idle", onTurnOn: vi.fn() };
}

const CAP = "Up to 3 agents at once. Close one with ✕ on its card first.";

describe("AgentBar", () => {
  it("shows one chip per agent, in order, then the add button", () => {
    render(
      <AgentBar
        max={3}
        agents={[entry("local:claude-code", "Claude Code", true), entry("local:codex", "Codex", false)]}
        addAgent={<button type="button">+ Add agent</button>}
      />,
    );
    const group = screen.getByRole("group", { name: "Agents in this conversation" });
    const buttons = within(group).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual([
      "Claude Code",
      "Codex",
      "+ Add agent",
    ]);
    expect(buttons[0]).toHaveAttribute("aria-pressed", "true");
    expect(buttons[1]).toHaveAttribute("aria-pressed", "false");
  });

  it("turns an off agent on, and never turns one off", () => {
    const on = entry("local:codex", "Codex", true);
    const off = entry("local:copilot", "Copilot", false);
    render(<AgentBar max={3} agents={[on, off]} addAgent={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Codex" }));
    fireEvent.click(screen.getByRole("button", { name: "Copilot" }));
    expect(on.onTurnOn).not.toHaveBeenCalled();
    expect(off.onTurnOn).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Codex" })).toHaveAttribute("aria-pressed", "true");
  });

  it("picks an agent that is on when the bar picks, and marks the current one", () => {
    const pick = vi.fn();
    const codex = { ...entry("local:codex", "Codex", true), onPick: pick, logoSrc: "/codex.svg" };
    const copilot = {
      ...entry("local:copilot", "Copilot", true),
      onPick: vi.fn(),
      current: true,
      logoSrc: "/copilot.svg",
    };
    render(<AgentBar max={3} agents={[codex, copilot]} addAgent={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Codex" }));
    expect(pick).toHaveBeenCalledTimes(1);
    expect(codex.onTurnOn).not.toHaveBeenCalled();
    const current = screen.getByRole("button", { name: "Copilot" });
    expect(current).toHaveAttribute("aria-current", "true");
    expect(current).toHaveAttribute("data-current", "true");
    expect(current.className).toContain("data-[state=on]:bg-primary");
    const other = screen.getByRole("button", { name: "Codex" });
    expect(other).not.toHaveAttribute("aria-current");
    expect(other).not.toHaveAttribute("data-current");
    expect(other.className).not.toContain("bg-primary");
    // A logo drawn in the brand orange would vanish on the filled chip.
    expect(current.querySelector("img")?.className).toContain("bg-card");
    expect(other.querySelector("img")?.className).not.toContain("bg-card");
  });

  it("holds back a fourth agent until one of three is turned off", () => {
    const three = [
      entry("local:codex", "Codex", true),
      entry("local:copilot", "Copilot", true),
      entry("local:claude-code", "Claude Code", true),
    ];
    const fourth = entry("local:antigravity", "Antigravity", false);
    const { rerender } = render(
      <AgentBar max={3} agents={[...three, fourth]} addAgent={null} />,
    );
    const chip = screen.getByRole("button", { name: "Antigravity" });
    expect(chip).toBeDisabled();
    expect(chip).toHaveAttribute("title", CAP);
    expect(screen.getByRole("button", { name: "Codex" })).toBeEnabled();

    rerender(
      <AgentBar
        max={3}
        agents={[{ ...three[0], on: false }, three[1], three[2], fourth]}
        addAgent={null}
      />,
    );
    expect(screen.getByRole("button", { name: "Antigravity" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Antigravity" })).not.toHaveAttribute("title", CAP);
  });

  it("marks each chip's state and status for styling", () => {
    render(
      <AgentBar
        max={3}
        agents={[
          { ...entry("local:codex", "Codex", true), status: "running" },
          entry("local:copilot", "Copilot", false),
        ]}
        addAgent={null}
      />,
    );
    const codex = screen.getByRole("button", { name: "Codex" });
    expect(codex).toHaveAttribute("data-slot", "agent-chip");
    expect(codex).toHaveAttribute("data-state", "on");
    expect(codex.querySelector("[data-status]")).toHaveAttribute("data-status", "running");
    const copilot = screen.getByRole("button", { name: "Copilot" });
    expect(copilot).toHaveAttribute("data-state", "off");
    expect(copilot.querySelector("[data-status]")).toHaveAttribute("data-status", "off");
  });
});
