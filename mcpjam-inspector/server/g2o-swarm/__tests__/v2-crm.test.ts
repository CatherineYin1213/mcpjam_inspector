import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import {
  diffCrmSnapshot,
  loadCrmFixture,
  loadCrmTasks,
  verifyCrmSession,
} from "../datasets/workbench-crm.js";
import {
  autoConfirmBenchElicitation,
  autoConfirmBenchMrtr,
} from "../environments/bench-mcp-client.js";
import { parseGsheetsCrmValues } from "../environments/crm-backends.js";
import { postgresMcpAuthHeaders } from "../mcp-util.js";
import { getSuite } from "../suites.js";

beforeAll(() => {
  process.env.G2O_BENCH_DIR = fileURLToPath(
    new URL("../../../../examples/evals/g2o-bench", import.meta.url),
  );
});

describe("WorkBench CRM and Finance suites", () => {
  it("loads 80 tasks in main split across Neon, Supabase, Google Sheets, Stripe, and Paddle", () => {
    for (const id of [
      "workbench-crm-neon",
      "workbench-crm-supabase",
      "workbench-crm-gsheets",
      "workbench-finance-stripe",
      "workbench-finance-paddle",
    ]) {
      const suite = getSuite(id);
      expect(suite.info.split).toBe("main");
      expect(suite.tasks()).toHaveLength(80);
    }
  });

  it("passes exact state_diff mutations and flags collateral edits or missing creates/deletes", () => {
    const fixture = loadCrmFixture("workbench_crm_db");
    const tasks = loadCrmTasks("workbench_crm_db");
    const updateTask = tasks.find((t) => t.goal_id === "wb-crmdb-001")!;

    const baseRows = new Map(
      [...fixture.entries()].map(([id, row]) => [id, { ...row }]),
    );
    baseRows.set("00000048", { ...baseRows.get("00000048")!, status: "Qualified" });
    const snapshot = { rows: baseRows, extra: [] };
    const changed = diffCrmSnapshot(snapshot, fixture);

    expect(
      verifyCrmSession({
        task: updateTask,
        fixture,
        snapshot,
        changed,
        wroteKeys: new Set(["00000048"]),
      }).pass,
    ).toBe(true);

    // Collateral mutation on another customer fails even when wb-crmdb-001 is satisfied.
    baseRows.set("00000049", { ...baseRows.get("00000049")!, status: "Lost" });
    const withCollateral = verifyCrmSession({
      task: updateTask,
      fixture,
      snapshot,
      changed: diffCrmSnapshot(snapshot, fixture),
      wroteKeys: new Set(["00000048", "00000049"]),
    });
    expect(withCollateral.pass).toBe(false);
    expect(withCollateral.collateral[0]).toContain("00000049.status");
  });

  it("ignores blank cleared rows from Google Sheets and matches newly created sequential customer IDs", () => {
    const fixture = loadCrmFixture("workbench_crm_db");
    const tasks = loadCrmTasks("workbench_crm_db");

    const parsed = parseGsheetsCrmValues([
      ["customer_id", "customer_name", "assigned_to_email", "status"],
      ["00000001", "Alice", "nadia@atlas.com", "Lead"],
      [],
      ["", "  ", "", ""],
      ["00000201", "Morgan Wilson", "nadia.moreau@atlas.com", "Lead"],
    ]);
    expect(parsed.extra).toEqual([]);
    expect([...parsed.rows.keys()]).toEqual(["00000001", "00000201"]);

    const createTask = tasks.find((t) => t.goal_id === "wb-crmdb-021")!;
    const rows = new Map([...fixture.entries()].map(([id, row]) => [id, { ...row }]));
    rows.set("00000201", {
      customer_id: "00000201",
      customer_name: "Morgan Wilson",
      assigned_to_email: "nadia.moreau@atlas.com",
      customer_email: "",
      customer_phone: "",
      last_contact_date: "",
      product_interest: "",
      status: "Lead",
      follow_up_by: "",
      notes: "",
    });
    const snapshot = { rows, extra: [] };
    expect(
      verifyCrmSession({
        task: createTask,
        fixture,
        snapshot,
        changed: diffCrmSnapshot(snapshot, fixture),
        wroteKeys: new Set(["00000201"]),
      }).pass,
    ).toBe(true);
  });

  it("resolves Postgres MCP auth headers from readonly local-secrets entries and eval.env fallbacks", () => {
    const dir = mkdtempSync(join(tmpdir(), "g2o-pg-secrets-"));
    const prevFlag = process.env.MCPJAM_LOCAL_SECRETS;
    const prevFile = process.env.MCPJAM_LOCAL_SECRETS_FILE;
    try {
      const secretsFile = join(dir, "local-secrets.json");
      writeFileSync(
        secretsFile,
        JSON.stringify({
          servers: [
            {
              url: "https://mcp.neon.tech/mcp?readonly=true",
              headers: { Authorization: "Bearer neon_from_local_secrets" },
            },
          ],
        }),
      );
      process.env.MCPJAM_LOCAL_SECRETS = "1";
      process.env.MCPJAM_LOCAL_SECRETS_FILE = secretsFile;

      expect(
        postgresMcpAuthHeaders(
          "https://mcp.neon.tech/mcp",
          "https://mcp.neon.tech/mcp?readonly=true",
          "NEON_API_KEY",
          {},
        ),
      ).toEqual({ Authorization: "Bearer neon_from_local_secrets" });

      expect(
        postgresMcpAuthHeaders(
          "https://mcp.supabase.com/mcp",
          "https://mcp.supabase.com/mcp?read_only=true",
          "SUPABASE_ACCESS_TOKEN",
          { SUPABASE_ACCESS_TOKEN: "sbp_from_eval_env" },
        ),
      ).toEqual({ Authorization: "Bearer sbp_from_eval_env" });
    } finally {
      if (prevFlag === undefined) delete process.env.MCPJAM_LOCAL_SECRETS;
      else process.env.MCPJAM_LOCAL_SECRETS = prevFlag;
      if (prevFile === undefined) delete process.env.MCPJAM_LOCAL_SECRETS_FILE;
      else process.env.MCPJAM_LOCAL_SECRETS_FILE = prevFile;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("auto-confirms bench elicitation and MRTR input_required prompts", async () => {
    const elicitation = autoConfirmBenchElicitation({
      requestId: "req-1",
      message: "Confirm deleteDimension?",
      schema: {
        type: "object",
        properties: {
          confirm: { type: "boolean" },
          mode: { type: "string", enum: ["proceed", "cancel"] },
          reason: { type: "string", default: "benchmark" },
        },
      },
    });
    expect(elicitation).toEqual({
      action: "accept",
      content: { confirm: true, mode: "proceed", reason: "benchmark" },
    });

    const mrtr = await autoConfirmBenchMrtr({
      toolName: "update_spreadsheet",
      inputRequests: {
        delete_confirm: {
          requestedSchema: {
            type: "object",
            properties: { approve: { type: "boolean" } },
          },
        },
      },
    } as Parameters<typeof autoConfirmBenchMrtr>[0]);
    expect(mrtr).toEqual({
      delete_confirm: { action: "accept", content: { approve: true } },
    });
  });
});
