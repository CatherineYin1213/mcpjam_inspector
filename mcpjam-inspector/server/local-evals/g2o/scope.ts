import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod/v4";
import {
  benchDir,
  firstName,
  loadWorkbenchWorld,
} from "../../g2o-swarm/datasets/workbench.js";
import type { G2OTask } from "../../g2o-swarm/types.js";
import type { HostToolInvocation } from "../../utils/harness/codex-appserver/bridge/host-tool-relay.js";

const labels = z.tuple([z.string().regex(/^owner:[a-z]+$/)]);
const state = z.enum(["Backlog", "In Progress", "In Review", "Done"]);
const team = "G2O WorkBench";
const linearEdit = z.union([
  z.strictObject({ id: z.string(), state }),
  z.strictObject({
    id: z.string(),
    labels,
    description: z.string().optional(),
  }),
]);
const linearCreate = z.strictObject({
  team: z.literal(team).optional(),
  title: z.string().trim().min(1).max(240),
  project: z.enum(["Design", "Back end", "Front end"]),
  labels,
  description: z.string().optional(),
  state,
  dueDate: z.iso.date(),
});
const issue = z.object({ issueIdOrKey: z.string() });
const transition = z.strictObject({
  issueIdOrKey: z.string(),
  cloudId: z.string().optional(),
  transition: z.strictObject({ id: z.string().regex(/^\d+$/) }),
});
const assign = z.strictObject({
  issueIdOrKey: z.string(),
  cloudId: z.string().optional(),
  fields: z
    .array(
      z.union([
        z.strictObject({ id: z.literal("labels"), value: labels }),
        z.strictObject({ id: z.literal("description"), value: z.string() }),
      ]),
    )
    .min(1)
    .max(2),
});

/** Expose only fields the PM suite can verify and put back. Bind calls to
 * the configured test site. A second creation cannot follow a lost response. */
export function scopeFor(suite: string, task: G2OTask) {
  if (suite !== "workbench-linear" && suite !== "workbench-jira") {
    return (call: HostToolInvocation) => call;
  }
  const linear = suite === "workbench-linear";
  const file = linear ? "id_map_linear_wb.json" : "id_map_jira.json";
  const world = loadWorkbenchWorld(file);
  const site = linear
    ? ""
    : z
        .object({ site: z.string().min(1) })
        .parse(
          JSON.parse(
            readFileSync(join(benchDir(), "data", "workbench", file), "utf8"),
          ),
        ).site;
  const owners = new Map(
    [...world.fixture.values()].map((row) => [
      "owner:" + firstName(row.assigned_to_email),
      row.assigned_to_email,
    ]),
  );
  function checked(key: string) {
    const id = world.keyToId.get(key);
    if (!id || !world.fixture.has(id))
      throw new Error("Use the test issue key from the WorkBench fixture.");
    return id;
  }
  function description(id: string, label: string) {
    const email = owners.get(label);
    if (!email) throw new Error("Choose an owner label from the test fixture.");
    return `WorkBench ID: ${id} | Assignee: ${email}`;
  }
  let canCreate =
    task.ground_truth?.kind === "state_diff" &&
    "created" in task.ground_truth &&
    task.ground_truth.created.length === 1;
  return ({ toolName, input }: HostToolInvocation): HostToolInvocation => {
    const args = z.record(z.string(), z.unknown()).parse(input);
    const send = (input: unknown) => ({ toolName, input });
    if (linear) {
      if (toolName === "list_issues" || toolName === "list_issue_statuses")
        return send({ ...args, team });
      if (toolName === "get_issue") {
        checked(z.string().parse(args.id));
        return send(args);
      }
      if (toolName !== "save_issue")
        throw new Error("Unsupported WorkBench tool.");
      if (!("id" in args) && canCreate) {
        const data = linearCreate.parse(args);
        const text = description("NEW", data.labels[0]);
        canCreate = false;
        return send({ ...data, team, description: text });
      }
      const data = linearEdit.parse(args);
      const id = checked(data.id);
      return send(
        "labels" in data
          ? { ...data, description: description(id, data.labels[0]) }
          : data,
      );
    }
    const atSite = (data: Record<string, unknown>) =>
      send({ ...data, cloudId: site });
    if (toolName === "searchJiraIssuesUsingJql") {
      const jql = z.string().parse(args.jql).trim();
      const [query, order] = jql.split(/\s+order\s+by\s+/i);
      if (order && !/^[\w ,."-]+$/.test(order))
        throw new Error("Unsupported sort order.");
      return atSite({
        ...args,
        jql: `project = WB AND (${query})${order ? " ORDER BY " + order : ""}`,
      });
    }
    const key = issue.parse(args).issueIdOrKey;
    const id = checked(key);
    if (toolName === "getJiraIssue" || toolName === "listJiraIssueTransitions")
      return atSite(args);
    if (toolName === "transitionJiraIssue")
      return atSite(transition.parse(args));
    if (toolName !== "editJiraIssue")
      throw new Error("Unsupported WorkBench tool.");
    const fields = assign.parse(args).fields.filter((f) => f.id === "labels");
    if (fields.length !== 1)
      throw new Error("Supply the owner label to reassign an issue.");
    return atSite({
      issueIdOrKey: key,
      fields: [
        fields[0],
        { id: "description", value: description(id, fields[0].value[0]) },
      ],
    });
  };
}
