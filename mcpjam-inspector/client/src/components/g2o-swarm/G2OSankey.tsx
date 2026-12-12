/**
 * Four-column Session-flow chart (goal -> behavior -> outcome -> sentiment).
 * Node height is the session count; a band is the sessions that moved between
 * two nodes. Bands where the end-state outcome and the user's sentiment
 * disagree are drawn in the destructive role.
 */
import { useMemo } from "react";
import type { G2OSankeyLink, G2OSankeyNode } from "./g2o-swarm-api";

const STAGES = ["goal", "behavior", "outcome", "sentiment"] as const;
const STAGE_TITLES: Record<(typeof STAGES)[number], string> = {
  goal: "Goal",
  behavior: "Behavior",
  outcome: "Outcome (end state)",
  sentiment: "Sentiment",
};

const WIDTH = 920;
const NODE_W = 10;
const GAP = 14;
const TOP = 28;

type Placed = G2OSankeyNode & { x: number; y: number; h: number; outY: number; inY: number };

export function G2OSankey({ nodes, links }: { nodes: G2OSankeyNode[]; links: G2OSankeyLink[] }) {
  const layout = useMemo(() => {
    const total = Math.max(1, ...STAGES.map((s) => nodes.filter((n) => n.stage === s).reduce((a, n) => a + n.count, 0)));
    const maxNodes = Math.max(1, ...STAGES.map((s) => nodes.filter((n) => n.stage === s).length));
    const scale = Math.max(14, Math.min(36, 320 / total));
    const height = TOP + total * scale + (maxNodes - 1) * GAP + 12;
    const colX = (i: number) => 8 + i * ((WIDTH - 200) / (STAGES.length - 1));
    const placed = new Map<string, Placed>();
    STAGES.forEach((stage, i) => {
      let y = TOP;
      for (const node of nodes.filter((n) => n.stage === stage).sort((a, b) => b.count - a.count)) {
        const h = node.count * scale;
        placed.set(node.id, { ...node, x: colX(i), y, h, outY: y, inY: y });
        y += h + GAP;
      }
    });
    const bands = links
      .slice()
      .sort((a, b) => (placed.get(a.source)?.y ?? 0) - (placed.get(b.source)?.y ?? 0))
      .map((link) => {
        const s = placed.get(link.source);
        const t = placed.get(link.target);
        if (!s || !t) return null;
        const w = link.count * scale;
        const y0 = s.outY + w / 2;
        const y1 = t.inY + w / 2;
        s.outY += w;
        t.inY += w;
        const x0 = s.x + NODE_W;
        const x1 = t.x;
        const mid = (x0 + x1) / 2;
        return {
          key: `${link.source}->${link.target}`,
          d: `M${x0},${y0} C${mid},${y0} ${mid},${y1} ${x1},${y1}`,
          w,
          discordant: (link.discordantCount ?? 0) > 0,
          title: `${s.label} → ${t.label}: ${link.count}${link.discordantCount ? ` (${link.discordantCount} disagree)` : ""}`,
        };
      })
      .filter((b): b is NonNullable<typeof b> => b !== null);
    return { placed: [...placed.values()], bands, height, colX };
  }, [nodes, links]);

  if (!nodes.length) {
    return <p className="text-sm text-muted-foreground">No labelled sessions yet.</p>;
  }

  return (
    <svg viewBox={`0 0 ${WIDTH} ${layout.height}`} className="w-full" role="img" aria-label="Session flow">
      {STAGES.map((stage, i) => (
        <text key={stage} x={layout.colX(i)} y={14} className="fill-muted-foreground text-[11px] uppercase tracking-wide">
          {STAGE_TITLES[stage]}
        </text>
      ))}
      {layout.bands.map((band) => (
        <path
          key={band.key}
          d={band.d}
          fill="none"
          strokeWidth={Math.max(1, band.w)}
          className={band.discordant ? "stroke-destructive/40" : "stroke-primary/20"}
        >
          <title>{band.title}</title>
        </path>
      ))}
      {layout.placed.map((node) => (
        <g key={node.id}>
          <rect x={node.x} y={node.y} width={NODE_W} height={Math.max(2, node.h)} rx={2} className="fill-foreground/70" />
          <text x={node.x + NODE_W + 6} y={node.y + Math.min(node.h, 24) / 2 + 4} className="fill-foreground text-[12px]">
            {node.label}
            <tspan className="fill-muted-foreground"> · {node.count}</tspan>
          </text>
        </g>
      ))}
    </svg>
  );
}
