import { describe, expect, it } from "vitest";
import { chromium, expect as browserExpect } from "@playwright/test";
import { createServer } from "vite";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { normalizeSessionUpdate } from "../trace-normalizer.js";

describe.skipIf(process.env.RUN_LOCAL_CODEX_SMOKE !== "1")(
  "Codex image browser smoke",
  () => {
    it("renders and downloads normalized generated and native images after reload", async () => {
      const data = readFileSync(
        resolve("client/public/openai_logo.png"),
      ).toString("base64");
      const events = [
        normalizeSessionUpdate({
          sessionUpdate: "tool_call",
          toolCallId: "image",
          title: "Image generation",
          status: "in_progress",
        }),
        normalizeSessionUpdate({
          sessionUpdate: "tool_call_update",
          toolCallId: "image",
          status: "completed",
          rawOutput: { status: "completed", result: data },
        }),
        normalizeSessionUpdate({
          sessionUpdate: "agent_message_chunk",
          content: { type: "image", data, mimeType: "image/png" },
        }),
      ].map((event, index) => ({
        ...event,
        sessionId: "images",
        seq: index + 1,
        at: index + 1,
      }));
      const vite = await createServer({
        configFile: resolve("e2e/local-codex.vite.config.ts"),
      });
      const browser = await chromium.launch({
        channel: process.env.PLAYWRIGHT_CHANNEL || "chrome",
      });
      try {
        await vite.listen();
        const page = await browser.newPage();
        await page.addInitScript(
          (records) =>
            sessionStorage.setItem(
              "image-test-events",
              JSON.stringify(records),
            ),
          events,
        );
        await page.goto(
          new URL("images.html", vite.resolvedUrls!.local[0]).href,
        );
        const images = page.getByRole("img", {
          name: "Image returned by Codex",
        });
        await browserExpect(images).toHaveCount(2);
        await browserExpect
          .poll(() =>
            images
              .first()
              .evaluate(
                (element) =>
                  element instanceof HTMLImageElement &&
                  element.naturalWidth > 0,
              ),
          )
          .toBe(true);
        const download = page.waitForEvent("download");
        await page
          .getByRole("link", { name: "Download image" })
          .first()
          .click();
        expect((await download).suggestedFilename()).toBe("codex-image.png");
        await page.reload();
        await browserExpect(images).toHaveCount(2);
        await browserExpect
          .poll(() =>
            images
              .last()
              .evaluate(
                (element) =>
                  element instanceof HTMLImageElement &&
                  element.naturalWidth > 0,
              ),
          )
          .toBe(true);
        await browserExpect(page.locator("body")).not.toContainText(
          data.slice(0, 100),
        );
        const artifacts = mkdtempSync(join(tmpdir(), "mcpjam-image-browser-"));
        await page.screenshot({ path: join(artifacts, "images.png") });
        process.stdout.write(`Image browser artifacts: ${artifacts}\n`);
      } finally {
        await browser.close();
        await vite.close();
      }
    }, 60_000);
  },
);
