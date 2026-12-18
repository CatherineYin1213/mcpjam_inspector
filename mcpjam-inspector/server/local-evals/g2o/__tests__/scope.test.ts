import { expect, it } from "vitest";
import { getSuite } from "../../../g2o-swarm/suites.js";
import {
  firstName,
  loadWorkbenchWorld,
} from "../../../g2o-swarm/datasets/workbench.js";
import { scopeFor } from "../scope.js";

function issue(file: string) {
  const world = loadWorkbenchWorld(file);
  const [row] = world.fixture.values();
  const id = world.idMap.get(row.task_id);
  if (!id) throw new Error("missing issue");
  return { id, label: "owner:" + firstName(row.assigned_to_email) };
}

it("only exposes restorable Linear edits on a fixture issue", () => {
  const { id, label } = issue("id_map_linear_wb.json");
  const scope = scopeFor(
    "workbench-linear",
    getSuite("workbench-linear").tasks()[0],
  );
  const save = (input: unknown) =>
    scope({ toolName: "save_issue", input }).input;
  expect(save({ id, state: "Done" })).toEqual({ id, state: "Done" });
  expect(save({ id, labels: [label] })).toMatchObject({
    id,
    labels: [label],
    description: expect.stringContaining("WorkBench ID:"),
  });
  expect(() => save({ id: "OTHER-50", state: "Done" })).toThrow();
  expect(() => save({ id, state: "Done", team: "other" })).toThrow();
  expect(() => save({ id, state: "Done", assignee: "other" })).toThrow();
  expect(() => save({ id, labels: ["owner:nobody"] })).toThrow();
  expect(() => save({ title: "extra" })).toThrow();
  expect(
    scope({ toolName: "list_issues", input: { team: "outside" } }).input,
  ).toEqual({ team: "G2O WorkBench" });
});

it("only permits one creation on an eligible Linear goal", () => {
  const { label } = issue("id_map_linear_wb.json");
  const task = getSuite("workbench-linear")
    .tasks()
    .find((t) => t.source.template_id === "wb-pm-t02");
  if (!task) throw new Error("no sample");
  const scope = scopeFor("workbench-linear", task);
  const call = {
    toolName: "save_issue",
    input: {
      title: "one test task",
      state: "Backlog",
      project: "Design",
      dueDate: "2023-12-11",
      labels: [label],
    },
  };
  expect(() =>
    scope({ ...call, input: { ...call.input, team: "another" } }),
  ).toThrow();
  expect(scope(call).input).toMatchObject({ team: "G2O WorkBench" });
  expect(() => scope(call)).toThrow();
});

it("binds Jira calls to the fixture site and limits issue changes", () => {
  const { id, label } = issue("id_map_jira.json");
  const scope = scopeFor(
    "workbench-jira",
    getSuite("workbench-jira").tasks()[0],
  );
  const run = (toolName: string, args: object) =>
    scope({ toolName, input: { cloudId: "other", issueIdOrKey: id, ...args } })
      .input;
  const update = { transition: { id: "33" } };
  expect(run("transitionJiraIssue", update)).toMatchObject({
    ...update,
    cloudId: expect.not.stringMatching(/^other$/),
  });
  expect(() =>
    run("transitionJiraIssue", { ...update, issueIdOrKey: "OTHER-101" }),
  ).toThrow();
  expect(() => run("transitionJiraIssue", { ...update, update: {} })).toThrow();
  expect(() => run("createJiraIssue", {})).toThrow();
  expect(() =>
    run("editJiraIssue", {
      fields: [{ id: "assignee", value: "another user" }],
    }),
  ).toThrow();
  const owner = { id: "labels", value: [label] };
  expect(run("editJiraIssue", { fields: [owner] })).toMatchObject({
    fields: [owner, { id: "description" }],
  });
  expect(
    run("searchJiraIssuesUsingJql", { jql: "status = Done ORDER BY key" }),
  ).toMatchObject({ jql: "project = WB AND (status = Done) ORDER BY key" });
});
