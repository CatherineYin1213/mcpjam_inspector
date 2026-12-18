/** The suites this build can run. Add a dataset × environment pair here. */
import { LITERATURE, PUBMEDQA, WEB_SEARCH } from "./datasets/answer.js";
import { makeAnswerSuite } from "./datasets/answer-suite.js";
import { makeCloudflareSuite, makeVisualSuite } from "./datasets/authored.js";
import { makeMcpmarkSuite } from "./datasets/mcpmark.js";
import { makeCommSuite } from "./datasets/workbench-comm.js";
import { makeCrmSuite } from "./datasets/workbench-crm.js";
import { makeWorkbenchSuite } from "./datasets/workbench-suite.js";
import { arxiv, exa, huggingface, pubmed, tavily } from "./environments/answer-servers.js";
import {
  gsheetsCrm,
  neonCrm,
  paddleFinance,
  stripeFinance,
  supabaseCrm,
} from "./environments/crm-backends.js";
import { githubWb } from "./environments/github-wb.js";
import { jiraWb } from "./environments/jira-wb.js";
import { linearWb } from "./environments/linear-wb.js";
import {
  mcpmarkGithubBackend,
  mcpmarkNeonBackend,
  mcpmarkNotionBackend,
  mcpmarkSupabaseBackend,
} from "./environments/mcpmark-backends.js";
import type { Suite } from "./suite.js";

const SUITES: Suite[] = [
  // Issues: WorkBench project management (50 goals × 3 servers = 150 tasks)
  makeWorkbenchSuite(linearWb),
  makeWorkbenchSuite(jiraWb),
  makeWorkbenchSuite(githubWb),
  // Docs & Repo: MCPMark Notion (38) and GitHub (33)
  makeMcpmarkSuite(mcpmarkNotionBackend),
  makeMcpmarkSuite(mcpmarkGithubBackend),
  // Databases: MCPMark PostgreSQL (31 × 2 = 62) + WorkBench CRM (80 × 3 = 240)
  makeMcpmarkSuite(mcpmarkNeonBackend),
  makeMcpmarkSuite(mcpmarkSupabaseBackend),
  makeCrmSuite(neonCrm),
  makeCrmSuite(supabaseCrm),
  makeCrmSuite(gsheetsCrm),
  // Communication: WorkBench Gmail + Google Calendar (75 goals/tasks)
  makeCommSuite(),
  // Finance: WorkBench CRM on Stripe & Paddle sandboxes (80 × 2 = 160)
  makeCrmSuite(stripeFinance),
  makeCrmSuite(paddleFinance),
  // Literature: LitSearch (60 × 2 = 120, main) & PubMedQA (50, extended)
  makeAnswerSuite(LITERATURE, arxiv),
  makeAnswerSuite(LITERATURE, huggingface),
  makeAnswerSuite(PUBMEDQA, pubmed),
  // Web search: SimpleQA + FRAMES (100 × 2 = 200)
  makeAnswerSuite(WEB_SEARCH, tavily),
  makeAnswerSuite(WEB_SEARCH, exa),
  // Authored split: Visual (Excalidraw 8, draw.io 8) & Cloud (Cloudflare 8)
  makeVisualSuite("excalidraw"),
  makeVisualSuite("drawio"),
  makeCloudflareSuite(),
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
