import { createContext, useContext, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@mcpjam/design-system/button";

/** Set by the compare layout; null while the pane is the only one left. */
const ComparePaneCloseContext = createContext<(() => void) | null>(null);

export function ComparePaneCloseProvider({
  onClose,
  children,
}: {
  onClose: (() => void) | null;
  children: ReactNode;
}) {
  return (
    <ComparePaneCloseContext.Provider value={onClose}>
      {children}
    </ComparePaneCloseContext.Provider>
  );
}

/** Takes this pane out of the comparison. Renders nothing outside one. */
export function ComparePaneCloseButton({ label }: { label: string }) {
  const onClose = useContext(ComparePaneCloseContext);
  if (!onClose) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      // Sits close to the settings button, so the pane's name keeps its room.
      className="-ml-2 -mr-1.5 size-7 shrink-0"
      aria-label={`Close ${label}`}
      title={`Close ${label}`}
      onClick={onClose}
    >
      <X className="size-4" />
    </Button>
  );
}
