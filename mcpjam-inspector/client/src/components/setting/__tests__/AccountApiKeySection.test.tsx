import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { AccountApiKeySection } from "../AccountApiKeySection";

it("offers a real hyperlink with concise retired-key guidance", () => {
  render(<AccountApiKeySection projectId={null} projectName="Demo" />);
  expect(screen.getByRole("link", { name: "Manage API keys" })).toHaveAttribute(
    "href",
    "/settings/api-keys",
  );
  expect(
    screen.getByText(
      "Project API keys are retired. Use a personal API key for SDK and CI access.",
    ),
  ).toBeInTheDocument();
});
