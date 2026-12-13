import { HOSTED_MODE } from "@/lib/config";
import {
  AgentSessionRequestError,
  mintAgentSessionNonce,
} from "./agent-session-socket";
import {
  grantLocalComputerConsent,
  loadStoredLocalComputerConsent,
} from "@/lib/local-computer-consent";

let pending: Promise<string | null> | null = null;

export function ensureLocalAgentConsent(): Promise<string | null> {
  if (HOSTED_MODE) return Promise.resolve(null);
  const stored = loadStoredLocalComputerConsent();
  if (stored) return Promise.resolve(stored.token);
  // All selected clients share one capability; concurrent grants would rotate it.
  pending ??= grantLocalComputerConsent()
    .then((granted) => {
      if (!granted)
        throw new Error("Couldn't authorize this machine. Try sending again.");
      return loadStoredLocalComputerConsent()?.token ?? null;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** Only explicit send/retry actions may renew a rejected machine capability. */
export async function withLocalAgentConsent<T>(
  action: (token: string | null) => Promise<T>,
  isCurrent: () => boolean = () => true,
): Promise<T> {
  const run = async () => {
    if (!isCurrent())
      throw new Error("The selected client changed. Send again.");
    const token = await ensureLocalAgentConsent();
    if (!isCurrent())
      throw new Error("The selected client changed. Send again.");
    return action(token);
  };
  try {
    return await run();
  } catch (error) {
    if (
      HOSTED_MODE ||
      !(error instanceof AgentSessionRequestError) ||
      error.code !== "local_consent_required"
    )
      throw error;
    // The nonce request already discarded the rejected token. Retry once with
    // the current grant, without repeating a prompt or CLI command.
    return run();
  }
}

export function mintAuthorizedAgentNonce(projectId: string): Promise<string> {
  return withLocalAgentConsent((consentToken) =>
    mintAgentSessionNonce({ projectId, consentToken }),
  );
}
