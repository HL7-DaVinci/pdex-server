import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import type { FhirResource } from "fhir/r4";
import { ClinicalTable } from "@/components/clinical-table";
import { JsonButton, NO_RESOURCE_TYPE } from "@/components/member/fhir-details";
import { QueryError } from "@/components/query-error";
import { fhirRequest } from "@/hooks/use-fhir-api";
import { parseNdjson } from "@/lib/async-job";

/** The query of an ndjson file of an async job. With no `url` nothing is read. */
export const ndjsonFileOptions = (url: string | undefined) =>
  queryOptions({
    queryKey: ["fhir", "async-job-file", url],
    queryFn:
      url === undefined
        ? skipToken
        : async () => {
            // The default Accept can give a Binary resource in place of the ndjson
            const { text } = await fhirRequest(url, {
              headers: { Accept: "application/fhir+ndjson" },
            });
            return { ...parseNdjson(text), text };
          },
    meta: { handledErrors: "all" },
  });

/** The lines of an ndjson file of an async job, read once for all views. With no `url` nothing is read. */
export const useNdjsonFile = (url: string | undefined) =>
  useQuery(ndjsonFileOptions(url));

export function BadLines({ lines }: { lines: number[] }) {
  if (lines.length === 0) return null;
  return (
    <p className="text-sm text-destructive-text">
      {`Lines that are not a JSON object: ${lines.join(", ")}`}
    </p>
  );
}

/** One row for each line of an ndjson file of an async job. */
export function NdjsonFile({ url }: { url: string }) {
  const query = useNdjsonFile(url);
  const resources = (query.data?.resources ?? []) as FhirResource[];
  const badLines = query.data?.badLines ?? [];

  return (
    <div className="space-y-2">
      <p className="font-mono text-xs break-all">{`GET ${url}`}</p>
      <QueryError error={query.error} />
      <BadLines lines={badLines} />
      <ClinicalTable
        columns={[
          {
            header: "Resource type",
            accessor: (resource) => resource.resourceType ?? NO_RESOURCE_TYPE,
          },
          {
            header: "ID",
            accessor: (resource) => resource.id ?? "-",
            className: "font-mono text-xs",
          },
          {
            header: "JSON",
            accessor: (resource) => <JsonButton resource={resource} />,
          },
        ]}
        data={resources}
        keyExtractor={(_, index) => index}
        loading={query.isLoading}
        emptyMessage="No resources in the file."
      />
    </div>
  );
}
