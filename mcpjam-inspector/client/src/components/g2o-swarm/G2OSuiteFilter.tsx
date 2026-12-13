/** Picks one G2O suite or all of them, for the cross-run Swarms pages. */
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@mcpjam/design-system/select";
import type { G2OSuite } from "./g2o-swarm-api";

const ALL = "all";

export function G2OSuiteFilter({
  suites,
  value,
  onChange,
}: {
  suites: G2OSuite[];
  value: string | null;
  onChange: (suite: string | null) => void;
}) {
  return (
    <Select value={value ?? ALL} onValueChange={(next) => onChange(next === ALL ? null : next)}>
      <SelectTrigger className="w-72">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All datasets and environments</SelectItem>
        {suites.map((suite) => (
          <SelectItem key={suite.id} value={suite.id}>
            {suite.dataset.id} · {suite.environment.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
