import { ToggleGroup, ToggleGroupItem } from "@mcpjam/design-system/toggle-group";

/** Compare shows every agent that is on side by side; Focus shows one. */
export type PlaygroundView = "compare" | "focus";

const ITEM_CLASS =
  "h-7 min-w-0 flex-none rounded-sm px-2.5 text-xs font-medium text-muted-foreground data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:text-card-foreground data-[state=on]:shadow-sm first:rounded-sm last:rounded-sm";

export function PlaygroundViewToggle({
  view,
  onViewChange,
}: {
  view: PlaygroundView;
  onViewChange: (view: PlaygroundView) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      value={view}
      onValueChange={(value) => {
        if (value === "compare" || value === "focus") onViewChange(value);
      }}
      aria-label="View"
      className="gap-0.5 bg-muted p-0.5"
    >
      <ToggleGroupItem value="focus" className={ITEM_CLASS}>
        Focus
      </ToggleGroupItem>
      <ToggleGroupItem value="compare" className={ITEM_CLASS}>
        Compare
      </ToggleGroupItem>
    </ToggleGroup>
  );
}
