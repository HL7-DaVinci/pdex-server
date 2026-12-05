import { Link } from "@tanstack/react-router";
import type { ExplanationOfBenefit } from "fhir/r4";
import { ClinicalTable } from "@/components/clinical-table";
import { QueryError } from "@/components/query-error";
import { TablePagination } from "@/components/table-pagination";
import { usePagedSearch } from "@/hooks/use-paged-search";
import { formatClinicalDate } from "@/lib/clinical-formatters";
import {
  authorizationNumber,
  codedText,
  decisionDate,
  formatPeriod,
  priorAuthStatus,
  validityPeriod,
  withCode,
} from "@/lib/member-record";
import { ResourceRef } from "./fhir-details";
import { ReferenceName } from "./record-source";

const NOT_PROVIDED = "Not provided";

export function PriorAuthList({ memberId }: { memberId: string }) {
  const { records, isLoading, isError, error, pagination } =
    usePagedSearch<ExplanationOfBenefit>("ExplanationOfBenefit", {
      patient: memberId,
      use: "preauthorization",
    });

  if (isError) {
    return (
      <QueryError
        error={error}
        fallback="Failed to load prior authorizations"
        className="p-6"
      />
    );
  }

  return (
    <div className="p-6 space-y-4">
      <h2 className="text-base font-semibold">Prior authorizations</h2>
      <p className="text-sm text-muted-foreground">
        Each ExplanationOfBenefit of the patient with the <code>use</code> set
        to <code>preauthorization</code>.
      </p>
      <ClinicalTable
        loading={isLoading}
        keyExtractor={(eob, index) => eob.id ?? index}
        data={records}
        emptyMessage="No prior authorizations found."
        columns={[
          {
            header: "ID",
            accessor: (eob) => <ResourceRef resource={eob} idOnly />,
          },
          {
            header: "Service",
            accessor: (eob) => {
              const [item] = eob.item ?? [];
              return (
                <Link
                  to="/patient/prior-authorizations/$id"
                  params={{ id: eob.id ?? "" }}
                  className="text-primary hover:underline"
                >
                  {codedText(item?.productOrService) ||
                    codedText(item?.category) ||
                    NOT_PROVIDED}
                </Link>
              );
            },
          },
          {
            header: "Status",
            accessor: (eob) => {
              const { label, code } = priorAuthStatus(eob);
              return withCode(label, code) || NOT_PROVIDED;
            },
          },
          {
            header: "Requested by",
            accessor: (eob) => <ReferenceName reference={eob.provider} />,
          },
          {
            header: "Decided",
            accessor: (eob) =>
              formatClinicalDate(decisionDate(eob)) || NOT_PROVIDED,
          },
          {
            header: "Valid",
            accessor: (eob) =>
              formatPeriod(validityPeriod(eob)) || NOT_PROVIDED,
          },
          { header: "Authorization number", accessor: authorizationNumber },
        ]}
      />
      <TablePagination {...pagination} />
    </div>
  );
}
