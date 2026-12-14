import { useCallback, useRef, type RefObject } from "react";
import { useStickToBottomContext } from "use-stick-to-bottom";

/** A trace selection takes precedence over the usual initial scroll to the end. */
export function LocalAgentScrollAnchor({
  anchorKey,
  revealKey,
}: {
  anchorKey: string;
  revealKey: RefObject<string | null>;
}) {
  const { scrollToBottom, stopScroll } = useStickToBottomContext();
  const lastAnchor = useRef<HTMLDivElement | null>(null);
  const ref = useCallback((node: HTMLDivElement | null) => {
    if (!node || node === lastAnchor.current) return;
    lastAnchor.current = node;
    const key = revealKey.current;
    revealKey.current = null;
    const target = key && node.parentElement?.querySelector<HTMLElement>(
      `[data-agent-message="${key}"]`,
    );
    if (!target) {
      void scrollToBottom("instant");
      return;
    }
    stopScroll();
    if (target instanceof HTMLDetailsElement) target.open = true;
    const focus = target.querySelector("summary") ?? target;
    if (focus === target) focus.tabIndex = -1;
    focus.focus({ preventScroll: true });
    focus.scrollIntoView?.({ block: "center" });
  }, [revealKey, scrollToBottom, stopScroll]);
  return <div key={anchorKey} ref={ref} aria-hidden />;
}
