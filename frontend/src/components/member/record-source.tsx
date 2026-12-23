import type { Reference } from "fhir/r4";
import { useState } from "react";
import { NameAndReference } from "@/components/name-and-reference";
import { Button } from "@/components/ui/button";
import { useReferenceName } from "@/hooks/use-member-api";
import { formatClinicalDate } from "@/lib/clinical-formatters";
import type { RecordSource } from "@/lib/member-record";
import { ResourceRef } from "./fhir-details";

export function ReferenceName({ reference }: { reference?: Reference }) {
  const name = useReferenceName(reference);
  return <NameAndReference name={name} reference={reference?.reference} />;
}

function SourceLine({ sources }: { sources: RecordSource[] }) {
  const author = sources.find((source) => source.role !== "transmitter");
  const sender = sources.find((source) => source.role === "transmitter");
  return (
    <span data-testid="source-line">
      {author ? (
        <>
          <ReferenceName reference={author.who} />
          {sender && (
            <>
              , sent by <ReferenceName reference={sender.who} />
            </>
          )}
        </>
      ) : (
        <>
          Sent by <ReferenceName reference={sender?.who} />
        </>
      )}
    </span>
  );
}

export function RecordSourceCell({
  sources,
  available,
}: {
  sources: RecordSource[];
  available: boolean;
}) {
  const [open, setOpen] = useState(false);

  if (!available) {
    return <span className="text-muted-foreground">Source not available</span>;
  }
  if (sources.length === 0) {
    return <span className="text-muted-foreground">No source recorded</span>;
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <SourceLine sources={sources} />
        <Button
          type="button"
          variant="link"
          size="xs"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          All sources
        </Button>
      </div>
      {open && (
        <ul className="space-y-0.5 text-xs text-muted-foreground">
          {sources.map((source, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a source has no id and the list never reorders
            <li key={index}>
              <span className="font-medium">{source.role}</span>
              {": "}
              <ReferenceName reference={source.who} />
              {source.recorded && `, ${formatClinicalDate(source.recorded)}`}
              {source.format && `, ${source.format}`}{" "}
              <ResourceRef resource={source.provenance} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
