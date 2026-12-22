import { useQueries } from "@tanstack/react-query";
import type { OperationOutcome } from "fhir/r4";
import { ndjsonFileOptions } from "@/components/async-job/ndjson-file";
import { ClinicalTable } from "@/components/clinical-table";
import { QueryError } from "@/components/query-error";
import type { ManifestFile } from "@/lib/async-job";
import { isOperationOutcome } from "@/lib/fhir-types";

interface IssueRow {
  severity: string;
  code: string;
  expression: string;
  diagnostics: string;
}

function issueRows(outcome: OperationOutcome): IssueRow[] {
  return (outcome.issue ?? []).map((issue) => ({
    severity: issue.severity ?? "-",
    code: issue.code ?? "-",
    expression: (issue.expression ?? []).join(", ") || "-",
    // A server can give the text in details in place of diagnostics
    diagnostics: issue.diagnostics ?? issue.details?.text ?? "-",
  }));
}

/**
 * The issues of the `error` files of a job manifest, in one table with the
 * values as sent. Renders nothing when there is no error file.
 */
export function ErrorIssues({ files }: { files: ManifestFile[] | undefined }) {
  const queries = useQueries({
    queries: (files ?? []).map((file) => ndjsonFileOptions(file.url)),
  });
  if (!files || files.length === 0) {
    return null;
  }
  const resources = queries.flatMap((query) => query.data?.resources ?? []);
  const outcomes = resources.filter(isOperationOutcome);
  const otherCount = resources.length - outcomes.length;
  const anyRead = queries.some((query) => query.isSuccess);
  const loading = queries.some((query) => query.isLoading);
  const badLines = queries.flatMap((query) => query.data?.badLines ?? []);
  return (
    <section className="space-y-3 border-t pt-4">
      <h3 className="text-sm font-semibold">Issues in the error file</h3>
      {queries.map((query, index) => (
        <QueryError
          // biome-ignore lint/suspicious/noArrayIndexKey: the files of a manifest never reorder
          key={index}
          error={query.error}
        />
      ))}
      {badLines.length > 0 && (
        <p className="text-sm text-destructive">
          {`Lines that are not a JSON object: ${badLines.join(", ")}`}
        </p>
      )}
      {/* With every read failed, nothing is known about the issues */}
      {(anyRead || loading) && (
        <ClinicalTable
          columns={[
            { header: "Severity", accessor: (row) => row.severity },
            {
              header: "Code",
              accessor: (row) => row.code,
              className: "font-mono text-xs",
            },
            {
              header: "Expression",
              accessor: (row) => row.expression,
              className: "font-mono text-xs break-all",
            },
            { header: "Diagnostics", accessor: (row) => row.diagnostics },
          ]}
          data={outcomes.flatMap(issueRows)}
          keyExtractor={(_, index) => index}
          loading={loading}
          emptyMessage="No issues in the error file"
        />
      )}
      {otherCount > 0 && (
        <p className="text-sm text-muted-foreground">
          {otherCount === 1
            ? "1 resource in the error file is not an OperationOutcome"
            : `${otherCount} resources in the error file are not OperationOutcomes`}
        </p>
      )}
    </section>
  );
}
