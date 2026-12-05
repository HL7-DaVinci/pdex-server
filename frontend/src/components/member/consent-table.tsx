import type { Consent, Reference } from "fhir/r4";
import { ClinicalTable } from "@/components/clinical-table";
import { QueryError } from "@/components/query-error";
import { TablePagination } from "@/components/table-pagination";
import { usePagedSearch } from "@/hooks/use-paged-search";
import { formatInstant } from "@/lib/clinical-formatters";
import {
  formatPeriod,
  PURPOSE_SYSTEM,
  performerActorsOf,
} from "@/lib/member-record";
import { ResourceRef } from "./fhir-details";
import { ReferenceName } from "./record-source";

type Purpose = "provider-access" | "payer-to-payer";

function choiceOf(consent: Consent, purpose: Purpose) {
  const type = consent.provision?.type;
  if (purpose !== "provider-access") return type;
  const label = type === "deny" ? "Stopped sharing" : "Started sharing";
  return type ? `${label} (${type})` : label;
}

export function ConsentTable({
  memberId,
  purpose,
  plan,
  emptyMessage,
}: {
  memberId: string;
  purpose: Purpose;
  plan: Reference | null;
  emptyMessage?: string;
}) {
  const { records, isLoading, isError, error, pagination } =
    usePagedSearch<Consent>(
      "Consent",
      {
        patient: memberId,
        category: `${PURPOSE_SYSTEM}|${purpose}`,
        ...(plan?.reference && {
          [purpose === "provider-access" ? "organization" : "actor"]:
            plan.reference,
        }),
        _sort: "-_lastUpdated",
      },
      // The server caches an equal search for 60 seconds, which would hide a new choice
      { headers: { "Cache-Control": "no-cache" } },
    );

  if (isError) {
    return (
      <QueryError error={error} fallback="Failed to load Consent records" />
    );
  }

  return (
    <>
      <ClinicalTable
        loading={isLoading}
        data={records}
        keyExtractor={(consent, index) => consent.id ?? index}
        emptyMessage={emptyMessage}
        columns={[
          {
            header: "ID",
            accessor: (consent) => <ResourceRef resource={consent} idOnly />,
          },
          ...(purpose === "payer-to-payer"
            ? [
                {
                  header: "Prior payer",
                  accessor: (consent: Consent) => (
                    <ReferenceName reference={performerActorsOf(consent)[0]} />
                  ),
                },
              ]
            : []),
          {
            header: "Period",
            accessor: (consent) => formatPeriod(consent.provision?.period),
          },
          {
            header: "Last updated",
            accessor: (consent) => formatInstant(consent.meta?.lastUpdated),
          },
          { header: "Status", accessor: (consent) => consent.status },
          {
            header: "Category",
            accessor: (consent) =>
              (consent.category ?? [])
                .flatMap((category) => category.coding ?? [])
                .map((coding) => coding.code)
                .filter(Boolean)
                .join(", "),
          },
          {
            header: "Choice",
            accessor: (consent) => choiceOf(consent, purpose),
          },
        ]}
      />
      <TablePagination {...pagination} />
    </>
  );
}
