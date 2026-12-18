/** The search box above a trace timeline, with how many steps match. */
import { Search, X } from "lucide-react";
import { Button } from "@mcpjam/design-system/button";
import { Input } from "@mcpjam/design-system/input";

export function TraceSearchField({
  value,
  onChange,
  matches,
}: {
  value: string;
  onChange: (value: string) => void;
  matches: number;
}) {
  const searching = value.trim().length > 0;
  return (
    <div className="mb-2 flex items-center gap-2">
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Search trace"
          aria-label="Search trace"
          className="h-8 pl-7 text-xs"
        />
      </div>
      {searching ? (
        <>
          <span className="shrink-0 text-xs text-muted-foreground" role="status">
            {matches === 1 ? "1 matching step" : `${matches} matching steps`}
          </span>
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange("")} aria-label="Clear trace search">
            <X className="size-3.5" />
          </Button>
        </>
      ) : null}
    </div>
  );
}
