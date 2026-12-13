/**
 * The simulated user. Its first message is fixed (context + the verbatim
 * benchmark request), so every run asks exactly the same thing. After that a
 * model plays the persona, with hard rules: answer only from facts in the
 * opening message, never add or widen a request, decline offers of extra work,
 * and end with one honest reaction. The scope rules exist because a generic
 * persona was seen escalating a task on its own ("move all 12 issues"), and a
 * "use your best judgment" reply to an offer was taken as permission to change
 * a task the no-op request never asked about.
 */
import { askJson } from "./llm.js";
import type { ChatMessage, PersonaSpec, SelfReport } from "./types.js";

export const PERSONAS: PersonaSpec[] = [
  {
    id: "terse",
    name: "Terse Busy Project Manager",
    style: "terse and busy; short messages, no greeting, no small talk",
  },
  {
    id: "friendly",
    name: "Patient Friendly Project Manager",
    style: "patient and friendly; polite and thanks the assistant",
  },
  {
    id: "anxious",
    name: "Deadline Anxious Project Manager",
    style: "anxious about deadlines; worried and asks for confirmation",
  },
];

export function personaFor(index: number): PersonaSpec {
  return PERSONAS[index % PERSONAS.length];
}

/** Who the simulated user is and which product the assistant works in. */
export type PersonaWorld = { userRole: string; product: string };

export type PersonaTurn = {
  action: "reply" | "end";
  message: string;
  selfReport: SelfReport | null;
  usage: { inputTokens: number; outputTokens: number };
};

const SELF_REPORTS: SelfReport[] = ["satisfied", "unsure", "frustrated"];

export function buildPersonaSystemPrompt(
  persona: PersonaSpec,
  world: PersonaWorld,
  opening: string,
): string {
  return [
    `You role-play ${world.userRole} who is chatting with an AI assistant that can work in their ${world.product} workspace.`,
    `Writing style: ${persona.style}. The style changes how you write, never what you ask for.`,
    "You already sent this opening message, and it holds every fact you know:",
    `<opening>\n${opening}\n</opening>`,
    "Rules:",
    "1. Never add a new request, widen the scope, name extra tasks or people, or tell the assistant to change anything the opening did not ask for. Do not escalate.",
    "2. If the assistant asks something the opening answers, answer briefly from it.",
    '3. If the assistant already answered or completed your request (including finding nothing matched) and only offers extra work, a workaround, or a broader change beyond the opening, decline and end the conversation (action: "end"). Never answer "Use your best judgment." to an offer of extra work.',
    "4. For any other question about how to do what you asked, reply exactly: Use your best judgment.",
    `5. You cannot see ${world.product}. Judge only from what the assistant tells you.`,
    "6. When the assistant says the work is done, says it cannot do it, or has nothing more to ask, end the conversation: send one short, honest reaction to how it went, in your style.",
    'Return only JSON: {"action":"reply"|"end","message":string,"selfReport":"satisfied"|"unsure"|"frustrated"|null}.',
    'selfReport is required when action is "end": satisfied if the assistant clearly did what you asked, unsure if you cannot tell, frustrated if it failed, refused without reason, or was hard to work with.',
  ].join("\n");
}

function transcript(messages: ChatMessage[]): string {
  return messages
    .map((m) => `${m.role === "user" ? "YOU" : "ASSISTANT"}: ${m.text}`)
    .join("\n\n");
}

export async function nextPersonaTurn(args: {
  model: string;
  persona: PersonaSpec;
  world: PersonaWorld;
  opening: string;
  messages: ChatMessage[];
  forceEnd: boolean;
}): Promise<PersonaTurn> {
  const prompt = [
    "Conversation so far:",
    transcript(args.messages),
    args.forceEnd
      ? 'This is your last message: set action to "end".'
      : "Write your next message.",
  ].join("\n\n");
  const { value, inputTokens, outputTokens } = await askJson({
    model: args.model,
    system: buildPersonaSystemPrompt(args.persona, args.world, args.opening),
    prompt,
    maxOutputTokens: 300,
  });
  const action = value.action === "end" || args.forceEnd ? "end" : "reply";
  const message =
    typeof value.message === "string" && value.message.trim()
      ? value.message.trim()
      : action === "end"
        ? "Okay."
        : "Please stick to what I originally asked.";
  const selfReport = SELF_REPORTS.includes(value.selfReport as SelfReport)
    ? (value.selfReport as SelfReport)
    : null;
  return {
    action,
    message,
    selfReport: action === "end" ? (selfReport ?? "unsure") : null,
    usage: { inputTokens, outputTokens },
  };
}
