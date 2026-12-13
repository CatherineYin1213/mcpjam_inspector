import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const authState: { user: { id: string } | null } = { user: null };

vi.mock("@/hooks/use-inspector-auth", () => ({
  useInspectorAuth: () => ({
    user: authState.user,
  }),
}));
vi.mock("@/components/onboard-agent/OnboardAgentButton", () => ({
  OnboardAgentButton: () => <button type="button">Onboard</button>,
}));

import { AuthUpperArea } from "../auth-upper-area";

describe("AuthUpperArea", () => {
  beforeEach(() => {
    authState.user = null;
  });

  it("hides the Onboard button when signed out", () => {
    render(<AuthUpperArea />);
    expect(screen.queryByRole("button", { name: "Onboard" })).toBeNull();
  });

  it("shows the Onboard button when signed in", () => {
    authState.user = { id: "user_1" };
    render(<AuthUpperArea />);
    expect(screen.getByRole("button", { name: "Onboard" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
  });

  it("hides header actions when signed out", () => {
    render(<AuthUpperArea />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});
