/**
 * The four TNT-LLM taxonomies behind the session flow, one card per column.
 * Each category shows how many sessions it labeled and how many of those
 * passed the end-state check, so a theme can be judged without the diagram.
 */
import { ChevronRight } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@mcpjam/design-system/collapsible";
import { STAGE_COLOR } from "@/components/shared/usage-insights/insights-sankey";
import type { G2OFlowAxis, G2OFlowCategory, G2OFlowReport } from "./g2o-swarm-api";

const STEP_LABEL: Record<G2OFlowReport["taxonomies"][G2OFlowAxis]["history"][number]["step"], string> = {
  generate: "Generated",
  update: "Updated",
  review: "Reviewed",
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type Row = G2OFlowCategory & { count: number; passed: number; verified: number };

function rowsFor(report: G2OFlowReport, axis: G2OFlowAxis): Row[] {
  const nodes = report.sankey.nodes.filter((n) => n.stage === axis);
  return report.taxonomies[axis].categories
    .map((c) => {
      const node = nodes.find((n) => n.key === c.id);
      const passed = node?.passed ?? 0;
      return { ...c, count: node?.count ?? 0, passed, verified: passed + (node?.failed ?? 0) };
    })
    .sort((a, b) => b.count - a.count);
}

function CategoryRow({ row, total, color }: { row: Row; total: number; color: string }) {
  const share = total ? row.count / total : 0;
  return (
    <li className="space-y-1 py-3">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm font-medium leading-snug">{row.name}</span>
          {row.tone ? (
            <span className="rounded-full border border-border px-1.5 text-[10px] leading-4 text-muted-foreground">
              {row.tone}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-1 text-xs tabular-nums">
          <span className="h-1.5 w-14 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <span className="block h-full rounded-full" style={{ width: `${share * 100}%`, backgroundColor: color }} />
          </span>
          <span className="font-medium">{row.count}</span>
          <span className="text-muted-foreground">
            {row.verified ? `${row.passed}/${row.verified} passed` : "not verified"}
          </span>
        </div>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{row.description}</p>
    </li>
  );
}

function AxisCard({ report, axis, title }: { report: G2OFlowReport; axis: G2OFlowAxis; title: string }) {
  const taxonomy = report.taxonomies[axis];
  const rows = rowsFor(report, axis);
  const total = rows.reduce((sum, r) => sum + r.count, 0);
  const agreement = report.method.classifierAgreement[axis];
  return (
    <section aria-label={`${title} taxonomy`} className="flex flex-col rounded-lg border border-border bg-background/40">
      <header className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="size-2 rounded-full" style={{ backgroundColor: STAGE_COLOR[axis].head }} aria-hidden="true" />
          <h4 className="text-sm font-semibold">{title}</h4>
        </div>
        <span className="text-xs text-muted-foreground tabular-nums">
          {plural(rows.length, "category", "categories")} · {plural(total, "session", "sessions")}
        </span>
      </header>
      <ul className="flex-1 divide-y divide-border/60 px-4">
        {rows.map((row) => (
          <CategoryRow key={row.id} row={row} total={total} color={STAGE_COLOR[axis].node} />
        ))}
      </ul>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5 text-[11px] text-muted-foreground">
        <ol aria-label="How the taxonomy grew" className="flex flex-wrap items-center gap-1">
          {taxonomy.history.map((h, i) => (
            <li key={`${h.step}-${h.batch}`} className="flex items-center gap-1">
              {i > 0 ? <ChevronRight className="size-3" aria-hidden="true" /> : null}
              <span className="rounded bg-muted px-1.5 py-0.5 tabular-nums">
                {STEP_LABEL[h.step]} {h.categories}
              </span>
            </li>
          ))}
        </ol>
        {agreement !== undefined ? (
          <span className="tabular-nums">Classifier agrees {Math.round(agreement * 100)}%</span>
        ) : null}
      </footer>
    </section>
  );
}

export function G2OTaxonomies({
  report,
  axes,
  titles,
}: {
  report: G2OFlowReport;
  axes: G2OFlowAxis[];
  titles: Record<G2OFlowAxis, string>;
}) {
  const categories = axes.reduce((sum, axis) => sum + report.taxonomies[axis].categories.length, 0);
  return (
    <Collapsible className="rounded-lg border border-border bg-card">
      <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-lg px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
        <ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" aria-hidden="true" />
        <span className="text-sm font-semibold">Taxonomies</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {axes.length} columns · {plural(categories, "category", "categories")}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 px-4 pb-4">
        <div className="grid items-start gap-3 lg:grid-cols-2">
          {axes.map((axis) => (
            <AxisCard key={axis} report={report} axis={axis} title={titles[axis]} />
          ))}
        </div>
        {report.method.labelErrors?.length ? (
          <p className="text-xs text-muted-foreground">
            {report.method.labelErrors.length} label batches failed and were labeled by the classifier:{" "}
            {report.method.labelErrors.join("; ")}
          </p>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}
