import { Link } from "@tanstack/react-router";
import type { ExplanationOfBenefit } from "fhir/r4";
import { PagedTable } from "@/components/paged-table";
import { QueryError } from "@/components/query-error";
import { usePagedSearch } from "@/hooks/use-paged-search";
import { formatClinicalDate } from "@/lib/clinical-formatters";
import {
  authorizationNumber,
  codedText,
  decisionDate,
  formatPeriod,
  NOT_PROVIDED,
  priorAuthStatus,
  validityPeriod,
  withCode,
} from "@/lib/member-record";
import { ResourceRef } from "./fhir-details";
import { ReferenceName } from "./record-source";

export function PriorAuthList({ memberId }: { memberId: string }) {
  const search = usePagedSearch<ExplanationOfBenefit>("ExplanationOfBenefit", {
    patient: memberId,
    use: "preauthorization",
  });
  const { isError, error } = search;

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
      <h2>Prior authorizations</h2>
      <p className="text-sm text-muted-foreground">
        Each ExplanationOfBenefit of the patient with the <code>use</code> set
        to <code>preauthorization</code>.
      </p>
      <PagedTable
        search={search}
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
    </div>
  );
}
