import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import { ProfileTab } from "../ProfileTab";

const auth = vi.hoisted(() => ({ user: null, isLoading: false }));
vi.mock("@workos-inc/authkit-react", () => ({
  useAuth: () => ({ ...auth, signIn: vi.fn() }),
}));
vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useMutation: () => vi.fn(),
}));
vi.mock("@/hooks/useProfilePicture", () => ({
  useProfilePicture: () => ({ profilePictureUrl: undefined }),
}));

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/settings" element={<ProfileTab />} />
        <Route path="/profile" element={<ProfileTab />} />
        <Route path="/settings/appearance" element={<p>Appearance page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  auth.isLoading = false;
});

it.each(["/settings", "/profile"])(
  "sends a signed-out visitor from %s to Appearance instead of a sign-in page",
  (path) => {
    renderAt(path);
    expect(screen.getByText("Appearance page")).toBeInTheDocument();
    expect(screen.queryByText(/sign in/i)).not.toBeInTheDocument();
  },
);

it("waits for the session before leaving Profile", () => {
  auth.isLoading = true;
  renderAt("/settings");
  expect(screen.queryByText("Appearance page")).not.toBeInTheDocument();
});
