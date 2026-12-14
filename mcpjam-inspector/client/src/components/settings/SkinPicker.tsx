import { usePreferencesStore } from "@/stores/preferences/preferences-provider";
import {
  SETTINGS_THEME_PRESETS,
  THEME_PRESET_OPTIONS,
  type ThemeMode,
  type ThemePreset,
} from "@/types/preferences/theme";
import { SkinPreview } from "./ThemePreview";

const SKIN_NOTES: Partial<Record<ThemePreset, string>> = {
  pixel: "Light mode only. Dark mode uses Default.",
  graphite: "Dark mode only. Light mode uses Default.",
  ledger: "Light mode only. Dark mode uses Default.",
};

const REQUIRED_SKIN_MODE: Partial<Record<ThemePreset, ThemeMode>> = {
  pixel: "light",
  graphite: "dark",
  ledger: "light",
};

export function SkinPicker() {
  const themePreset = usePreferencesStore((s) => s.themePreset);
  const themeMode = usePreferencesStore((s) => s.themeMode);
  const setThemePreset = usePreferencesStore((s) => s.setThemePreset);
  const setThemePreference = usePreferencesStore((s) => s.setThemePreference);
  const skins = THEME_PRESET_OPTIONS.filter((option) =>
    SETTINGS_THEME_PRESETS.includes(option.value),
  );

  const selectSkin = (value: ThemePreset) => {
    setThemePreset(value);
    const requiredMode = REQUIRED_SKIN_MODE[value];
    if (requiredMode && themeMode !== requiredMode) {
      setThemePreference(requiredMode);
    }
  };

  return (
    <fieldset className="space-y-4">
      <legend className="text-base font-semibold">Skin</legend>
      <p className="text-sm text-foreground">
        Change the colors and shapes across MCPJam.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {skins.map(({ value, label }) => {
          const note = SKIN_NOTES[value];
          const requiredMode = REQUIRED_SKIN_MODE[value];
          return (
            <label key={value} className="relative cursor-pointer">
              <input
                type="radio"
                aria-label={label}
                aria-describedby={note ? `skin-${value}-note` : undefined}
                name="theme-preset"
                value={value}
                checked={themePreset === value}
                onChange={() => selectSkin(value)}
                onClick={() => {
                  if (
                    themePreset === value &&
                    requiredMode &&
                    themeMode !== requiredMode
                  ) {
                    setThemePreference(requiredMode);
                  }
                }}
                className="peer sr-only"
              />
              <span className="flex h-full flex-col gap-3 rounded-lg border border-input bg-background p-2 peer-checked:border-ring peer-checked:bg-accent peer-checked:ring-1 peer-checked:ring-ring peer-focus-visible:ring-2 peer-focus-visible:ring-ring hover:bg-accent/50">
                <SkinPreview preset={value} />
                <span className="py-1 text-center font-semibold">{label}</span>
                {note && (
                  <span
                    id={`skin-${value}-note`}
                    className="text-center text-xs text-muted-foreground"
                  >
                    {note}
                  </span>
                )}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
