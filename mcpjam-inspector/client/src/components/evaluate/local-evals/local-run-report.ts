import type { LocalEvalCaseResult, LocalEvalRun } from "./local-evals-api";

export type ReportCell = {
  key: string;
  label?: string;
  entry?: LocalEvalCaseResult;
};

type ReportRow = {
  key: string;
  caseTitle: string;
  prompt: string;
  polarity: "positive" | "negative";
  trial: number;
  entries: Map<string, LocalEvalCaseResult>;
};

export function buildLocalRunReport(
  run: LocalEvalRun,
  comparison?: LocalEvalRun,
) {
  const sources = comparison
    ? [
        { run, label: "Current" },
        { run: comparison, label: "Comparison" },
      ]
    : [{ run, label: undefined }];

  // Local result IDs are derived from the case, client and trial. They repeat
  // when the same suite is run again, so columns also need the run ID.
  const columns = sources.flatMap(({ run, label }) =>
    run.harnesses.map((harnessId) => ({
      key: `${run.id}:${harnessId}`,
      harnessId,
      label,
      run,
      summary: run.summaries.find((item) => item.harnessId === harnessId),
    })),
  );
  const rows = new Map<string, ReportRow>();
  for (const { run } of sources) {
    for (const entry of run.results) {
      const { caseId, caseTitle, trial, prompt, polarity = "positive" } = entry;
      // A saved case can be edited between runs. Keep different inputs visible.
      const key = JSON.stringify([caseId, trial, prompt, polarity]);
      let row = rows.get(key);
      if (!row) {
        row = { key, caseTitle, prompt, polarity, trial, entries: new Map() };
        rows.set(key, row);
      }
      row.entries.set(`${run.id}:${entry.harnessId}`, entry);
    }
  }
  return {
    sources,
    columns,
    rows: Array.from(rows.values(), ({ entries, ...row }) => ({
      ...row,
      cells: columns.map(({ key, label }) => ({
        key,
        label,
        entry: entries.get(key),
      })),
    })),
  };
}
