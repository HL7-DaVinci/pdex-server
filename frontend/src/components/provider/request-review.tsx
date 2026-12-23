import type { Parameters } from "fhir/r4";
import { TriangleAlert } from "lucide-react";
import { useEffect, useRef } from "react";
import { ClinicalTable } from "@/components/clinical-table";
import { CodeView } from "@/components/code-view";
import { CopyButton } from "@/components/copy-button";
import { ErrorBody } from "@/components/error-body";
import { JsonButton } from "@/components/member/fhir-details";
import { QueryError } from "@/components/query-error";
import { Button } from "@/components/ui/button";
import type { FhirError } from "@/hooks/use-fhir-api";
import {
  emptyCountText,
  emptyFieldCount,
  fieldsFromBlock,
  type MemberBlock,
  memberLabel,
  missingCountText,
  missingElements,
} from "@/lib/provider-match";

// The route keeps the error, so a later mount must not move the page again
const broughtIntoView = new WeakSet<FhirError>();

export function KickOffAnswer({ error }: { error: FhirError }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (broughtIntoView.has(error)) return;
    broughtIntoView.add(error);
    container.current?.focus({ preventScroll: true });
    container.current?.scrollIntoView({ block: "center" });
  }, [error]);
  return (
    <div ref={container} tabIndex={-1} className="space-y-2">
      {error.status !== undefined && (
        <p className="font-mono text-xs">{`Kick-off answer: ${error.status}`}</p>
      )}
      <QueryError error={error} />
      {error.operationOutcome && (
        <JsonButton resource={error.operationOutcome} />
      )}
      {error.body && (
        <ErrorBody body={error.body} label="Kick-off answer body" />
      )}
    </div>
  );
}

function CellParts({ parts }: { parts: (string | undefined)[] }) {
  const shown = parts.filter(Boolean);
  if (shown.length === 0) return "-";
  return (
    <span className="flex flex-wrap gap-x-3">
      {shown.map((part, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a list can hold one value two times
        <span key={index}>{part}</span>
      ))}
    </span>
  );
}

function coverageSummary(block: MemberBlock) {
  const { memberId, payor } = fieldsFromBlock(block);
  return <CellParts parts={[memberId, payor.identifier?.value]} />;
}

function consentSummary(block: MemberBlock) {
  const { practitionerNpi, organizationNpi, attestedOn } =
    fieldsFromBlock(block);
  const npis = [practitionerNpi, organizationNpi].filter(Boolean).join(" / ");
  return <CellParts parts={[npis, attestedOn]} />;
}

export function RequestReview({
  blocks,
  request,
  sending,
  error,
  onBack,
  onSend,
}: {
  blocks: MemberBlock[];
  request: Parameters;
  sending: boolean;
  error: FhirError | null;
  onBack: () => void;
  onSend: () => void;
}) {
  const json = JSON.stringify(request, null, 2);
  const flagged = blocks.flatMap((block, index) => {
    const missing = missingElements(block);
    return missing.length > 0 ? [{ block, index, missing }] : [];
  });
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <h3>{`Request body: Parameters, ${blocks.length} MemberBundle`}</h3>
        <CopyButton text={json} size="xs" />
      </div>
      <ClinicalTable
        data={blocks.map((block, index) => ({ block, index }))}
        keyExtractor={(row) => row.index}
        columns={[
          { header: "#", accessor: (row) => row.index + 1 },
          {
            header: "MemberPatient",
            accessor: (row) => memberLabel(row.block),
          },
          {
            header: "CoverageToMatch",
            accessor: (row) => coverageSummary(row.block),
            className: "font-mono text-xs",
          },
          {
            header: "Consent",
            accessor: (row) => consentSummary(row.block),
            className: "font-mono text-xs",
          },
          {
            header: "Check",
            accessor: (row) => {
              const missing = missingElements(row.block).length;
              if (missing > 0) {
                return (
                  <span className="text-warning-text">
                    {missingCountText(missing)}
                  </span>
                );
              }
              const empty = emptyFieldCount(row.block);
              return empty > 0 ? emptyCountText(empty) : "";
            },
          },
        ]}
      />
      <CodeView value={json} language="json" label="Request body" />
      {flagged.length > 0 && (
        <div className="flex gap-3 rounded-md border border-warning p-3 text-sm text-warning-text">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <div className="space-y-1">
            <p>
              Elements that the IG profiles require are missing. The request can
              still be sent.
            </p>
            <ul className="list-disc space-y-0.5 pl-5">
              {flagged.map(({ block, index, missing }) => {
                const label = memberLabel(block);
                return (
                  <li key={index}>
                    {`MemberBundle ${index + 1} ${label.startsWith("(") ? label : `(${label})`}: ${missing.map(({ path }) => path).join(", ")}`}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={onBack}>
          Back: Members
        </Button>
        <Button size="sm" disabled={sending} onClick={onSend}>
          Send
        </Button>
      </div>
      {error && <KickOffAnswer error={error} />}
    </div>
  );
}
