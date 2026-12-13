import { HOSTED_MODE } from "@/lib/config";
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
