import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConnectViewHeader } from "../ConnectViewHeader";

vi.mock("@/hooks/useComputersEnabled", () => ({
  useComputersEnabled: () => false,
}));
vi.mock("@/hooks/useSkillsEnabled", () => ({
  useSkillsEnabled: () => false,
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

describe("ConnectViewHeader — Client tab", () => {
  it("offers Client only while a preview is available on Servers", () => {
    const onChange = vi.fn();
    const header = (previewedHostId: string | null) => (
      <ConnectViewHeader
        value="servers"
        previewedHostId={previewedHostId}
        onChange={onChange}
      />
    );
    const { rerender } = render(header(null));
    expect(screen.queryByRole("button", { name: "Client" })).toBeNull();

    rerender(header("host-1"));
    fireEvent.click(screen.getByRole("button", { name: "Client" }));
    expect(onChange).toHaveBeenCalledWith("host");

    rerender(header(null));
    expect(screen.queryByRole("button", { name: "Client" })).toBeNull();
  });

  it("keeps the current section marked on Compare without a preview", () => {
    render(
      <ConnectViewHeader
        value="host"
        previewedHostId={null}
        onChange={vi.fn()}
      />,
    );
    const client = screen.getByRole("button", { name: "Client" });
    expect(client).toHaveAttribute("aria-current", "page");
    expect(client).toBeDisabled();
  });
});
