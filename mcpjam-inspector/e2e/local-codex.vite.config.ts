import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { telemetrySourceCatalogsPlugin } from "../client/vite-telemetry-catalog";

export default defineConfig({
  root: path.resolve(__dirname, "fixtures/local-codex"),
  publicDir: path.resolve(__dirname, "../client/public"),
  cacheDir: path.resolve(__dirname, "../node_modules/.vite-local-codex"),
  plugins: [telemetrySourceCatalogsPlugin(), react(), tailwindcss()],
  define: {
    "import.meta.env.VITE_MCPJAM_LOCAL_AGENT_SESSIONS_ENABLED":
      JSON.stringify("true"),
  },
  resolve: {
    alias: {
      "@mcpjam/widget-react": path.resolve(__dirname, "../../widget-react/src/index.ts"),
      "@mcpjam/chat-ui/json-tokens": path.resolve(__dirname, "../../chat-ui/src/json-tokens.ts"),
      "@mcpjam/chat-ui/thread-helpers": path.resolve(__dirname, "../../chat-ui/src/thread-helpers.ts"),
      "@mcpjam/chat-ui/trace": path.resolve(__dirname, "../../chat-ui/src/trace.ts"),
      "@mcpjam/chat-ui": path.resolve(__dirname, "../../chat-ui/src/index.ts"),
      "@repo/assets": path.resolve(__dirname, "../client/src/assets"),
      "@/shared": path.resolve(__dirname, "../shared"),
      "@": path.resolve(__dirname, "../client/src"),
    },
    dedupe: ["react", "react-dom"],
  },
  server: {
    host: "127.0.0.1",
    port: 0,
    fs: { allow: [path.resolve(__dirname, "../..")] },
  },
});
