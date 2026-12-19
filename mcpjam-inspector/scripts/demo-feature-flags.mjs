/**
 * Feature flags for `npm run start:demo`. The launcher passes these as
 * `MCPJAM_FEATURE_FLAGS` and clears `MCPJAM_FEATURE_FLAGS_FILE`, so flags set in
 * the operator's shell or ~/.mcpjam/g2o.env cannot turn on unfinished
 * features. A key not listed here is off; list a flag as `true` to show it in
 * the demo, and update the demo section of docs/local-secrets.md to match.
 */
export const DEMO_FEATURE_FLAGS = Object.freeze({
  // Playground Events tab: not ready for the demo.
  "mcp-events-enabled": false,
});
