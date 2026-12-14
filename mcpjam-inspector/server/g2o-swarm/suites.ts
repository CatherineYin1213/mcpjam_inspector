/** The suites this build can run. Add a dataset × environment pair here. */
import { LITERATURE, PUBMEDQA, WEB_SEARCH } from "./datasets/answer.js";
import { makeAnswerSuite } from "./datasets/answer-suite.js";
import { makeWorkbenchSuite } from "./datasets/workbench-suite.js";
import { arxiv, exa, huggingface, pubmed, tavily } from "./environments/answer-servers.js";
import { githubWb } from "./environments/github-wb.js";
import { jiraWb } from "./environments/jira-wb.js";
import { linearWb } from "./environments/linear-wb.js";
import type { Suite } from "./suite.js";

const SUITES: Suite[] = [
  makeWorkbenchSuite(linearWb),
  makeWorkbenchSuite(jiraWb),
  makeWorkbenchSuite(githubWb),
  // Read-only: graded by the agent's answer, nothing to reset.
  makeAnswerSuite(LITERATURE, arxiv),
  makeAnswerSuite(LITERATURE, huggingface),
  makeAnswerSuite(PUBMEDQA, pubmed),
  makeAnswerSuite(WEB_SEARCH, tavily),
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
