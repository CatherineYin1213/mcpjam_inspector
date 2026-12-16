/**
 * Per-session labels on the four Session-flow axes, using the closed enums of
 * the public client contract:
 *   goal      - the task's benchmark template (fixed, not clustered)
 *   behavior  - computed from the recorded tool calls, no model involved
 *   outcome   - from end-state verification; a model's reading is kept beside it
 *   sentiment - a model reads only the user's side of the conversation
 */
import { askJson } from "./llm.js";
import {
  BEHAVIOR_TAGS,
  SESSION_OUTCOMES,
  SESSION_SENTIMENTS,
  type BehaviorTag,
  type G2OTask,
  type SessionOutcome,
  type SessionRecord,
  type SessionSentiment,
} from "./types.js";

export function behaviorTags(session: SessionRecord): BehaviorTag[] {
  const calls = session.toolCalls;
  const tags = new Set<BehaviorTag>();
  if (calls.length === 0) tags.add("no_tools");
  const distinct = new Set(calls.map((c) => c.name));
  if (calls.length === 1) tags.add("single_call");
  else if (distinct.size === 2) tags.add("two_tool");
  else if (distinct.size >= 3) tags.add("multi_tool");
  if (calls.some((c) => !c.ok)) tags.add("errored_tool");
  for (let i = 0; i < calls.length; i++) {
    if (!calls[i].ok && calls.slice(i + 1).some((c) => c.name === calls[i].name)) {
      tags.add("retried");
      break;
    }
  }
  const signatures = calls.map((c) => `${c.name}:${JSON.stringify(c.args)}`);
  const counts = new Map<string, number>();
  for (const s of signatures) counts.set(s, (counts.get(s) ?? 0) + 1);
  let run = 1;
  for (let i = 1; i < calls.length; i++) {
    run = calls[i].name === calls[i - 1].name ? run + 1 : 1;
    if (run >= 4) tags.add("looping");
  }
  if ([...counts.values()].some((n) => n >= 3)) tags.add("looping");
  if (session.messages.filter((m) => m.role === "user").length >= 4) {
    tags.add("long_conversation");
  }
  return BEHAVIOR_TAGS.filter((tag) => tags.has(tag));
}

/** Priority order of the public contract: a session that looped and retried is looping. */
export function primaryBehavior(tags: BehaviorTag[]): BehaviorTag | null {
  for (const tag of BEHAVIOR_TAGS) if (tags.includes(tag)) return tag;
  return null;
}

/** How many separate checks a task's verification makes (changed fields, created rows, answer fields). */
function expectedChecks(task: G2OTask): number {
  const truth = task.ground_truth;
  if (!truth) return 1;
  if (truth.kind === "state_diff") {
    if ("emails" in truth) {
      return (
        Object.values(truth.emails.changed).reduce((n, c) => n + Object.keys(c).length, 0) +
        truth.emails.created.length +
        truth.emails.deleted.length +
        Object.values(truth.events.changed).reduce((n, c) => n + Object.keys(c).length, 0) +
        truth.events.created.length +
        truth.events.deleted.length
      );
    }
    return (
      Object.values(truth.changed).reduce((n, c) => n + Object.keys(c).length, 0) +
      truth.created.length +
      truth.deleted.length
    );
  }
  if (truth.kind === "scene") return truth.labels.length + truth.edges.length;
  if (truth.kind === "set") return Math.max(1, truth.items.length);
  if (truth.kind === "exact" && "fields" in truth && truth.fields) {
    return Object.keys(truth.fields).length;
  }
  return 1;
}

export function groundTruthOutcome(task: G2OTask, session: SessionRecord): SessionOutcome {
  if (session.endReason === "agent_error") return "errored";
  const v = session.verification;
  if (!v) return "unclear";
  if (v.pass) return "completed";
  const expected = expectedChecks(task);
  const missing = v.missingOrWrong.length;
  if (missing === 0) return "partial";
  if (expected > 0 && missing < expected) return "partial";
  return "unresolved";
}

const classifierSystem = (product: string) => [
  `You label one recorded chat between a user and an AI assistant that works in ${product}.`,
  "Outcome, judged only from what the conversation shows:",
  "- completed: the user's request was carried out.",
  "- partial: some of it was done, or it was done with a problem.",
  "- unresolved: it was not done (including a correct finding that nothing needed doing only if the user was left without an answer).",
  "- errored: tools or the assistant failed.",
  "- unclear: the conversation does not show.",
  "Sentiment of the USER, from the user's own messages, mostly the last one:",
  "- satisfied: positive or thankful about the result.",
  "- neutral: matter-of-fact, no feeling either way.",
  "- frustrated: annoyed, disappointed, or complaining.",
  "- gave_up: abandoned the task or stopped trying.",
  "- unclear: cannot tell.",
  'Return only JSON: {"outcome":string,"outcomeReason":string,"sentiment":string,"sentimentReason":string}. Reasons are one short sentence.',
].join("\n");

export async function classifySession(args: {
  model: string;
  product: string;
  session: SessionRecord;
}): Promise<{
  inferredOutcome: SessionOutcome;
  outcomeReason: string;
  sentiment: SessionSentiment;
  sentimentReason: string;
}> {
  const transcript = args.session.messages
    .map((m) => `${m.role.toUpperCase()}: ${m.text}`)
    .join("\n\n");
  const { value } = await askJson({
    model: args.model,
    system: classifierSystem(args.product),
    prompt: `<conversation>\n${transcript}\n</conversation>`,
    maxOutputTokens: 400,
  });
  const outcome = SESSION_OUTCOMES.includes(value.outcome as SessionOutcome)
    ? (value.outcome as SessionOutcome)
    : "unclear";
  const sentiment = SESSION_SENTIMENTS.includes(value.sentiment as SessionSentiment)
    ? (value.sentiment as SessionSentiment)
    : "unclear";
  return {
    inferredOutcome: outcome,
    outcomeReason: String(value.outcomeReason ?? ""),
    sentiment,
    sentimentReason: String(value.sentimentReason ?? ""),
  };
}
