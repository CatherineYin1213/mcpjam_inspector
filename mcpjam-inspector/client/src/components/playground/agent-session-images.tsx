import { useState } from "react";
import { Button } from "@mcpjam/design-system/button";
import type { AgentImage } from "@/shared/agent-session-image";

function AgentSessionImage({
  image,
  agentName,
}: {
  image: AgentImage;
  agentName: string;
}) {
  const [failed, setFailed] = useState(false);
  const src = `data:${image.mimeType};base64,${image.data}`;
  return (
    <figure className="space-y-2 rounded-lg border border-border p-2">
      {failed ? (
        <p className="p-2 text-sm text-muted-foreground">
          Couldn't display this image. Download it to inspect the file.
        </p>
      ) : (
        <img
          src={src}
          alt={`Image returned by ${agentName}`}
          className="h-auto max-h-[36rem] w-full rounded-md object-contain"
          onError={() => setFailed(true)}
        />
      )}
      <figcaption>
        <Button variant="outline" size="sm" asChild>
          <a
            href={src}
            download={`${agentName.toLowerCase()}-image.${image.mimeType.split("/")[1]}`}
          >
            Download image
          </a>
        </Button>
      </figcaption>
    </figure>
  );
}

export function AgentSessionImages({
  images,
  agentName,
}: {
  images: AgentImage[];
  agentName: string;
}) {
  return (
    <div className="space-y-3 ph-no-capture" data-private>
      {images.map((image, index) => (
        <AgentSessionImage
          key={`${index}:${image.data.slice(-32)}`}
          image={image}
          agentName={agentName}
        />
      ))}
    </div>
  );
}

export function isTruncatedImageOutput(output: unknown): boolean {
  return (
    !!output &&
    typeof output === "object" &&
    "truncated" in output &&
    output.truncated === true &&
    "preview" in output &&
    typeof output.preview === "string" &&
    /"result"\s*:\s*"(?:iVBORw0KGgo|\/9j\/|R0lGOD|UklGR)/.test(output.preview)
  );
}
