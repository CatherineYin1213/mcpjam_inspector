import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { HomeTab } from "../HomeTab";

const navigate = vi.hoisted(() => vi.fn());

vi.mock("convex/react", () => ({ useQuery: () => undefined }));
vi.mock("@workos-inc/authkit-react", () => ({
  useAuth: () => ({ user: null }),
}));
vi.mock("@/lib/app-navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/app-navigation")>()),
  useAppNavigate: () => navigate,
}));

it("opens Servers from Get started, not the organization sign-in page", () => {
  render(
    <MemoryRouter initialEntries={["/home"]}>
      <HomeTab projectId={null} organizationId={null} />
    </MemoryRouter>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Get started" }));

  expect(navigate).toHaveBeenCalledExactlyOnceWith("/servers");
});
