/** The suites this build can run. Add a dataset × environment pair here. */
import { LITERATURE, WEB_SEARCH } from "./datasets/answer.js";
import { makeAnswerSuite } from "./datasets/answer-suite.js";
import { makeMcpmarkSuite } from "./datasets/mcpmark.js";
import { makeCommSuite } from "./datasets/workbench-comm.js";
import { makeCrmSuite } from "./datasets/workbench-crm.js";
import { makeWorkbenchSuite } from "./datasets/workbench-suite.js";
import { arxiv, exa, huggingface } from "./environments/answer-servers.js";
import { gsheetsCrm, paddleFinance } from "./environments/crm-backends.js";
import { jiraWb } from "./environments/jira-wb.js";
import { linearWb } from "./environments/linear-wb.js";
import { mcpmarkNeonBackend } from "./environments/mcpmark-backends.js";
import type { Suite } from "./suite.js";

const SUITES: Suite[] = [
  // Issues: WorkBench project management (50 Linear + 43 Jira = 93 tasks)
  makeWorkbenchSuite(linearWb),
  makeWorkbenchSuite(jiraWb),
  // Databases: MCPMark PostgreSQL on Neon (14) + WorkBench CRM on Google Sheets (80)
  makeMcpmarkSuite(mcpmarkNeonBackend),
  makeCrmSuite(gsheetsCrm),
  // Communication: WorkBench Google Calendar (9)
  makeCommSuite(),
  // Finance: WorkBench CRM on Paddle sandbox (70)
  makeCrmSuite(paddleFinance),
  // Literature: LitSearch on arXiv (60) & Hugging Face (60) = 120 tasks
  makeAnswerSuite(LITERATURE, arxiv),
  makeAnswerSuite(LITERATURE, huggingface),
  // Web search: SimpleQA (60) + FRAMES (40) on Exa = 100 tasks
  makeAnswerSuite(WEB_SEARCH, exa),
];

export const DEFAULT_SUITE_ID = SUITES[0].info.id;

/** Runs saved before suites existed have `server: "linear_wb"` and no suite id. */
export function suiteIdOf(config: { suite?: string }): string {
  return config.suite ?? DEFAULT_SUITE_ID;
}

export function listSuites(): Suite[] {
  return SUITES;
}

export function getSuite(id: string | undefined): Suite {
  const suite = SUITES.find((s) => s.info.id === (id ?? DEFAULT_SUITE_ID));
  if (!suite) throw new Error(`Unknown suite: ${id}`);
  return suite;
}
