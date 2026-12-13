import { useInspectorAuth } from "@/hooks/use-inspector-auth";
import {
  ActiveServerSelector,
  ActiveServerSelectorProps,
} from "@/components/ActiveServerSelector";
import { OnboardAgentButton } from "@/components/onboard-agent/OnboardAgentButton";
import { ProjectClientBootstrap } from "@/components/hosts/ProjectClientBootstrap";
import type { ClientBootstrapProps } from "@/components/Header";

interface AuthUpperAreaProps {
  activeServerSelectorProps?: ActiveServerSelectorProps;
  clientBootstrapProps?: ClientBootstrapProps;
}

export function AuthUpperArea({
  activeServerSelectorProps,
  clientBootstrapProps,
}: AuthUpperAreaProps) {
  const { user } = useInspectorAuth();

  return (
    <div className="ml-auto flex h-full flex-1 items-center gap-2 no-drag min-w-0">
      {clientBootstrapProps ? (
        <ProjectClientBootstrap {...clientBootstrapProps} />
      ) : null}
      {activeServerSelectorProps ? (
        <div className="flex-1 min-w-0 h-full pr-2">
          <ActiveServerSelector
            {...activeServerSelectorProps}
            className="h-full"
          />
        </div>
      ) : (
        <div className="flex-1 min-w-0 h-full pr-2" />
      )}
      <div className="ml-auto flex items-center gap-2 shrink-0">
        {user && <OnboardAgentButton />}
      </div>
    </div>
  );
}
