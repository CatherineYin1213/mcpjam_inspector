/**
 * The arguments a tool was called with. Codex records them inside an envelope
 * that names the server and tool; every other agent records them bare.
 */
export function toolCallArguments(input: unknown): unknown {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return input;
  const isEnvelope =
    Object.keys(input).length === 3 &&
    "server" in input &&
    typeof input.server === "string" &&
    "tool" in input &&
    typeof input.tool === "string" &&
    "arguments" in input;
  return isEnvelope ? input.arguments : input;
}
