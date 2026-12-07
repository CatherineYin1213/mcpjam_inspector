import { z } from "zod";

export const MAX_AGENT_IMAGE_CHARS = 8 * 1024 * 1024;
const ImageMimeTypeSchema = z.enum([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);
export const AgentImageSchema = z
  .object({
    mimeType: ImageMimeTypeSchema,
    data: z
      .string()
      .min(16)
      .max(MAX_AGENT_IMAGE_CHARS)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .refine(
    ({ data, mimeType }) => imageMimeType(data) === mimeType,
    "Image header does not match its type",
  );
export type AgentImage = z.infer<typeof AgentImageSchema>;

function imageMimeType(
  data: string,
): z.infer<typeof ImageMimeTypeSchema> | undefined {
  if (data.startsWith("iVBORw0KGgo")) return "image/png";
  if (data.startsWith("/9j/")) return "image/jpeg";
  if (data.startsWith("R0lGODdh") || data.startsWith("R0lGODlh"))
    return "image/gif";
  if (data.startsWith("UklGR") && data.slice(11, 16) === "XRUJQ")
    return "image/webp";
  return undefined;
}

export function parseAgentImage(
  data: unknown,
  mimeType?: unknown,
): AgentImage | null {
  if (typeof data !== "string") return null;
  const parsed = AgentImageSchema.safeParse({
    data,
    mimeType: mimeType ?? imageMimeType(data),
  });
  return parsed.success ? parsed.data : null;
}
