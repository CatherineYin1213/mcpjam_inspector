import type { ToolCallContent } from "@agentclientprotocol/sdk";
import {
  parseAgentImage,
  type AgentImage,
} from "../../../shared/agent-session-image.js";

/** Codex image generation returns PNG base64 in rawOutput.result. Extract before bounding JSON. */
export function toolImages(
  content: readonly ToolCallContent[] | null | undefined,
  rawOutput: unknown,
) {
  const images: AgentImage[] = [];
  for (const block of content ?? []) {
    if (images.length >= 4) break;
    if (block.type !== "content" || block.content.type !== "image") continue;
    const image = parseAgentImage(block.content.data, block.content.mimeType);
    if (image) images.push(image);
  }
  let output = rawOutput;
  if (rawOutput && typeof rawOutput === "object" && "result" in rawOutput) {
    const image = parseAgentImage(rawOutput.result);
    if (image) {
      if (
        images.length < 4 &&
        !images.some((entry) => entry.data === image.data)
      )
        images.push(image);
      output = {
        ...rawOutput,
        result: {
          type: "image",
          mimeType: image.mimeType,
          base64Characters: image.data.length,
        },
      };
    }
  }
  return { images, output };
}
