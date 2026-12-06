import {
  AgentSessionImages,
  isTruncatedImageOutput,
} from "./agent-session-images";
import { MemoizedMarkdown } from "@/components/chat-v2/thread/memomized-markdown";
import { UserMessageBubble } from "@/components/chat-v2/thread/user-message-bubble";
import type { AgentTranscriptItem } from "@/lib/agent-session-view";

export function AgentSessionTranscript({
  items,
  agentName,
}: {
  items: AgentTranscriptItem[];
  agentName: string;
}) {
  return (
    <div
      className="mx-auto w-full max-w-4xl space-y-5 p-4 ph-no-capture"
      data-private
    >
      {items.map((item) => {
        switch (item.type) {
          case "user":
            return (
              <UserMessageBubble key={item.id}>
                <div className="whitespace-pre-wrap break-words">
                  {item.text}
                </div>
              </UserMessageBubble>
            );
          case "assistant":
            return (
              <MemoizedMarkdown
                key={item.id}
                content={item.text}
                hideFromReplay
              />
            );
          case "image":
            return (
              <AgentSessionImages
                agentName={agentName}
                key={`image:${item.id}`}
                images={item.images}
              />
            );
          case "thought":
            return (
              <details key={item.id} className="text-sm text-muted-foreground">
                <summary>Reasoning</summary>
                <MemoizedMarkdown content={item.text} hideFromReplay />
              </details>
            );
          case "plan":
            return (
              <details key={item.id} className="text-sm" open>
                <summary>Plan</summary>
                <ul className="space-y-2 py-2">
                  {item.entries.map((entry, i) => (
                    <li key={i}>
                      {entry.status === "completed" ? "✓ " : "• "}
                      {entry.content}{" "}
                      <span className="text-muted-foreground">
                        ({entry.status})
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            );
          case "tool":
            return (
              <div key={item.id} className="space-y-3">
                <details className="rounded-lg border border-border p-3 text-sm">
                  <summary className="cursor-pointer break-words">
                    {item.title}{" "}
                    <span className="text-muted-foreground">
                      · {item.status.replaceAll("_", " ")}
                    </span>
                  </summary>
                  {item.locations?.map((path) => (
                    <p key={path} className="mt-2 break-all font-mono">
                      {path}
                    </p>
                  ))}
                  {item.input !== undefined && (
                    <pre className="mt-2 overflow-auto whitespace-pre-wrap break-all">
                      {JSON.stringify(item.input, null, 2)}
                    </pre>
                  )}
                  {item.text && (
                    <pre className="mt-2 overflow-auto whitespace-pre-wrap break-all">
                      {item.text}
                    </pre>
                  )}
                  {item.output !== undefined &&
                    !isTruncatedImageOutput(item.output) && (
                      <pre className="mt-2 overflow-auto whitespace-pre-wrap break-all">
                        {JSON.stringify(item.output, null, 2)}
                      </pre>
                    )}
                </details>
                {item.images?.length ? (
                  <AgentSessionImages
                    images={item.images}
                    agentName={agentName}
                  />
                ) : null}
                {isTruncatedImageOutput(item.output) && (
                  <p className="rounded-md border border-border p-3 text-sm text-muted-foreground">
                    This saved image was truncated before it could be displayed.
                    Ask {agentName} to generate it again.
                  </p>
                )}
              </div>
            );
        }
      })}
    </div>
  );
}
