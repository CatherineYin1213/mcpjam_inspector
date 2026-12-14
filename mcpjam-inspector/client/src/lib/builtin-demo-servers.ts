import { EXCALIDRAW_SERVER_CONFIG } from "@/lib/excalidraw-quick-connect";
import type { ServerWithName } from "@/hooks/use-app-state";
import type { ServerFormData } from "@/shared/types.js";

export type BuiltinDemoServerAuth = "none" | "oauth";

export interface BuiltinDemoServerPreset {
  id: string;
  label: string;
  category: string;
  description: string;
  auth: BuiltinDemoServerAuth;
  config: ServerFormData;
}

/**
 * Curated remote HTTP MCP servers offered in local / signed-out Connect views.
 * "none" presets work with zero login or API key; "oauth" presets trigger
 * standard MCP OAuth sign-in against the provider.
 */
export const BUILTIN_DEMO_MCP_SERVERS: readonly BuiltinDemoServerPreset[] = [
  // --- No sign-in required ---
  {
    id: "excalidraw",
    label: "Excalidraw",
    category: "MCP App",
    description: "Interactive hand-drawn diagrams rendered inline as an MCP App.",
    auth: "none",
    config: EXCALIDRAW_SERVER_CONFIG,
  },
  {
    id: "drawio",
    label: "draw.io",
    category: "MCP App",
    description: "Generate architecture diagrams and flowcharts in draw.io format.",
    auth: "none",
    config: {
      name: "draw.io",
      type: "http",
      url: "https://mcp.draw.io/mcp",
      useOAuth: false,
    },
  },
  {
    id: "context7",
    label: "Context7",
    category: "Docs",
    description: "Fetch up-to-date library docs and version-accurate code examples.",
    auth: "none",
    config: {
      name: "Context7",
      type: "http",
      url: "https://mcp.context7.com/mcp",
      useOAuth: false,
    },
  },
  {
    id: "deepwiki",
    label: "DeepWiki",
    category: "Codebase",
    description: "Read architecture docs and ask questions about public GitHub repos.",
    auth: "none",
    config: {
      name: "DeepWiki",
      type: "http",
      url: "https://mcp.deepwiki.com/mcp",
      useOAuth: false,
    },
  },
  {
    id: "pubmed",
    label: "PubMed",
    category: "Research",
    description: "Search biomedical literature, abstracts, and citations on PubMed.",
    auth: "none",
    config: {
      name: "PubMed",
      type: "http",
      url: "https://pubmed.mcp.claude.com/mcp",
      useOAuth: false,
    },
  },
  {
    id: "huggingface",
    label: "Hugging Face",
    category: "ML & Papers",
    description: "Look up models, datasets, Spaces, and daily ML papers.",
    auth: "none",
    config: {
      name: "Hugging Face",
      type: "http",
      url: "https://huggingface.co/mcp",
      useOAuth: false,
    },
  },
  {
    id: "exa",
    label: "Exa",
    category: "Web Search",
    description: "Semantic web search and page retrieval for up-to-date context.",
    auth: "none",
    config: {
      name: "Exa",
      type: "http",
      url: "https://mcp.exa.ai/mcp",
      useOAuth: false,
    },
  },
  {
    id: "microsoft-learn",
    label: "Microsoft Learn",
    category: "Docs",
    description: "Search official Microsoft, Azure, and .NET documentation.",
    auth: "none",
    config: {
      name: "Microsoft Learn",
      type: "http",
      url: "https://learn.microsoft.com/api/mcp",
      useOAuth: false,
    },
  },
  {
    id: "cloudflare-docs",
    label: "Cloudflare Docs",
    category: "Docs",
    description: "Search Cloudflare Workers, Pages, and developer platform docs.",
    auth: "none",
    config: {
      name: "Cloudflare Docs",
      type: "http",
      url: "https://docs.mcp.cloudflare.com/mcp",
      useOAuth: false,
    },
  },

  // --- OAuth sign-in ---
  {
    id: "linear",
    label: "Linear",
    category: "Issues",
    description: "Search and manage Linear issues, projects, and cycles.",
    auth: "oauth",
    config: {
      name: "Linear",
      type: "http",
      url: "https://mcp.linear.app/mcp",
      useOAuth: true,
    },
  },
  {
    id: "notion",
    label: "Notion",
    category: "Workspace",
    description: "Read, search, and update Notion pages and databases.",
    auth: "oauth",
    config: {
      name: "Notion",
      type: "http",
      url: "https://mcp.notion.com/mcp",
      useOAuth: true,
    },
  },
  {
    id: "jira",
    label: "Jira",
    category: "Issues",
    description: "Query and update Atlassian Jira issues and project boards.",
    auth: "oauth",
    config: {
      name: "Jira",
      type: "http",
      url: "https://mcp.atlassian.com/v2/mcp?tools=all",
      useOAuth: true,
    },
  },
  {
    id: "supabase",
    label: "Supabase",
    category: "Database",
    description: "Inspect Supabase projects and run read-only SQL queries.",
    auth: "oauth",
    config: {
      name: "Supabase",
      type: "http",
      url: "https://mcp.supabase.com/mcp?read_only=true",
      useOAuth: true,
    },
  },
  {
    id: "neon",
    label: "Neon",
    category: "Database",
    description: "Explore Neon Postgres branches and schemas in read-only mode.",
    auth: "oauth",
    config: {
      name: "Neon",
      type: "http",
      url: "https://mcp.neon.tech/mcp?readonly=true",
      useOAuth: true,
    },
  },
  {
    id: "stripe",
    label: "Stripe",
    category: "Payments",
    description: "Inspect customers, invoices, and Stripe developer documentation.",
    auth: "oauth",
    config: {
      name: "Stripe",
      type: "http",
      url: "https://mcp.stripe.com",
      useOAuth: true,
    },
  },
  {
    id: "cloudflare",
    label: "Cloudflare",
    category: "Cloud",
    description: "Manage Cloudflare Workers, KV, D1, and account resources.",
    auth: "oauth",
    config: {
      name: "Cloudflare",
      type: "http",
      url: "https://mcp.cloudflare.com/mcp",
      useOAuth: true,
    },
  },
];

function normalizeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== "string" && !(raw instanceof URL)) return null;
  try {
    const parsed = new URL(String(raw));
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return null;
  }
}

/** True when a workspace already has this built-in preset by name or URL. */
export function isBuiltinDemoServerConfigured(
  preset: BuiltinDemoServerPreset,
  workspaceServers: Record<string, ServerWithName>,
): boolean {
  const presetUrl = normalizeHttpUrl(preset.config.url);
  const presetName = preset.config.name.trim().toLowerCase();
  for (const [name, server] of Object.entries(workspaceServers)) {
    if (name.trim().toLowerCase() === presetName) return true;
    const serverUrl = normalizeHttpUrl(
      "url" in server.config ? server.config.url : null,
    );
    if (presetUrl && serverUrl && presetUrl === serverUrl) return true;
  }
  return false;
}
