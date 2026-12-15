import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SkinPicker } from "../SkinPicker";
import { ThemePreview } from "../ThemePreview";

const prefs = vi.hoisted(() => ({
  themePreset: "default" as string,
  themeMode: "light" as "light" | "dark",
  setThemePreset: vi.fn(),
  setThemePreference: vi.fn(),
}));

vi.mock("@/stores/preferences/preferences-provider", () => ({
  usePreferencesStore: (selector: (state: typeof prefs) => unknown) =>
    selector(prefs),
}));

describe("SkinPicker", () => {
  beforeEach(() => {
    prefs.themePreset = "default";
    prefs.themeMode = "light";
    prefs.setThemePreset.mockClear();
    prefs.setThemePreference.mockClear();
  });

  it("offers Default, Pixel, Graphite and Ledger only", () => {
    render(<SkinPicker />);
    expect(
      screen.getAllByRole("radio").map((radio) => radio.getAttribute("value")),
    ).toEqual(["default", "pixel", "graphite", "ledger"]);
  });

  it("checks the stored skin", () => {
    prefs.themePreset = "pixel";
    render(<SkinPicker />);
    expect(screen.getByRole("radio", { name: "Pixel" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Default" })).not.toBeChecked();
  });

  it("saves the chosen skin", () => {
    render(<SkinPicker />);
    fireEvent.click(screen.getByRole("radio", { name: "Pixel" }));
    expect(prefs.setThemePreset).toHaveBeenCalledTimes(1);
    expect(prefs.setThemePreset).toHaveBeenCalledWith("pixel");
    expect(prefs.setThemePreference).not.toHaveBeenCalled();
  });

  it.each(["Pixel", "Ledger"] as const)(
    "switches to light mode when picking %s from dark mode",
    (label) => {
      prefs.themeMode = "dark";
      render(<SkinPicker />);
      fireEvent.click(screen.getByRole("radio", { name: label }));
      expect(prefs.setThemePreset).toHaveBeenCalledWith(label.toLowerCase());
      expect(prefs.setThemePreference).toHaveBeenCalledWith("light");
    },
  );

  it("switches to dark mode when picking Graphite from light mode", () => {
    prefs.themeMode = "light";
    render(<SkinPicker />);
    fireEvent.click(screen.getByRole("radio", { name: "Graphite" }));
    expect(prefs.setThemePreset).toHaveBeenCalledWith("graphite");
    expect(prefs.setThemePreference).toHaveBeenCalledWith("dark");
  });

  it("activates the matching mode when clicking an already-selected skin in the wrong mode", () => {
    prefs.themePreset = "pixel";
    prefs.themeMode = "dark";
    render(<SkinPicker />);
    fireEvent.click(screen.getByRole("radio", { name: "Pixel" }));
    expect(prefs.setThemePreference).toHaveBeenCalledWith("light");
  });

  it("leaves dark mode alone when picking Default", () => {
    prefs.themePreset = "graphite";
    prefs.themeMode = "dark";
    render(<SkinPicker />);
    fireEvent.click(screen.getByRole("radio", { name: "Default" }));
    expect(prefs.setThemePreset).toHaveBeenCalledWith("default");
    expect(prefs.setThemePreference).not.toHaveBeenCalled();
  });

  it("says Pixel is light only", () => {
    render(<SkinPicker />);
    expect(
      screen.getByRole("radio", { name: "Pixel" }),
    ).toHaveAccessibleDescription("Light mode only. Dark mode uses Default.");
  });

  it("says Ledger is light only", () => {
    render(<SkinPicker />);
    expect(
      screen.getByRole("radio", { name: "Ledger" }),
    ).toHaveAccessibleDescription("Light mode only. Dark mode uses Default.");
  });

  it("says Graphite is dark only", () => {
    render(<SkinPicker />);
    expect(
      screen.getByRole("radio", { name: "Graphite" }),
    ).toHaveAccessibleDescription("Dark mode only. Light mode uses Default.");
  });

  it("checks nothing for a skin it does not list", () => {
    prefs.themePreset = "brutalist";
    render(<SkinPicker />);
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).not.toBeChecked();
    }
  });

  it("previews each skin in its own colours", () => {
    render(<SkinPicker />);
    const card = (name: string) =>
      screen.getByRole("radio", { name }).closest("label");
    expect(card("Pixel")?.querySelector(".theme-preview-pixel")).toBeTruthy();
    expect(card("Default")?.querySelector(".theme-preview-light")).toBeTruthy();
    expect(
      card("Graphite")?.querySelector(".theme-preview-graphite"),
    ).toBeTruthy();
    expect(card("Ledger")?.querySelector(".theme-preview-ledger")).toBeTruthy();
  });

  // Graphite repaints dark parts of the page, but the Dark card shows Default.
  it("marks the Dark and System cards' dark half as a preview", () => {
    for (const mode of ["dark", "system"] as const) {
      const { container, unmount } = render(<ThemePreview mode={mode} />);
      const dark = container.querySelector(".dark");
      expect(dark, mode).toHaveClass("theme-preview-dark");
      unmount();
    }
  });
});
