/**
 * Why a local-harness launch from the run sheet cannot start yet, or null.
 * A local suite's servers are picked in that sheet, so this is where a
 * launch with no MCP server is caught.
 */
export function localRunBlockedReason({
  runnableCasesCount,
  selectedServerCount,
}: {
  runnableCasesCount: number;
  selectedServerCount: number;
}): string | null {
  if (runnableCasesCount === 0) {
    return "Add at least one prompt test case to run on local harnesses.";
  }
  if (selectedServerCount === 0) {
    return "Pick at least one MCP server for the local agents.";
  }
  return null;
}
