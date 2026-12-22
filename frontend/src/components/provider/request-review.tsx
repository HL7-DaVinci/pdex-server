import type { Parameters } from "fhir/r4";
import { Copy, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { ClinicalTable } from "@/components/clinical-table";
import { CodeView } from "@/components/code-view";
import { ErrorBody } from "@/components/error-body";
import { JsonButton } from "@/components/member/fhir-details";
import { QueryError } from "@/components/query-error";
import { Button } from "@/components/ui/button";
import type { FhirError } from "@/hooks/use-fhir-api";
import {
  emptyFieldCount,
  fieldsFromBlock,
  type MemberBlock,
  memberLabel,
  missingCountText,
  missingElements,
} from "@/lib/provider-match";

export function KickOffAnswer({ error }: { error: FhirError }) {
  return (
    <div className="space-y-2">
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

/** `what` names the copied text in the toast. */
export async function copy(text: string, what = "JSON") {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied to clipboard`);
  } catch {
    toast.error("Failed to copy to clipboard");
  }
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
        <h3 className="text-sm font-semibold">
          {`Request body: Parameters, ${blocks.length} MemberBundle`}
        </h3>
        <Button
          variant="outline"
          size="sm"
          className="h-6 px-2 text-xs"
          onClick={() => void copy(json)}
        >
          <Copy aria-hidden className="size-3" />
          Copy
        </Button>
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
              return empty > 0
                ? `${empty} empty ${empty === 1 ? "field" : "fields"}`
                : "";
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
