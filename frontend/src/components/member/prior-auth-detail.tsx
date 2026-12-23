import { Link } from "@tanstack/react-router";
import type { ExplanationOfBenefitTotal, Reference } from "fhir/r4";
import { ClinicalTable } from "@/components/clinical-table";
import { Detail, DetailList } from "@/components/detail-list";
import { LoadingLine } from "@/components/loading-line";
import { QueryError } from "@/components/query-error";
import { Badge } from "@/components/ui/badge";
import { usePriorAuthorization } from "@/hooks/use-member-api";
import { formatClinicalDate } from "@/lib/clinical-formatters";
import {
  adjudicationValue,
  authorizationNumber,
  codedText,
  decisionDate,
  denialReasons,
  itemDecision,
  itemDecisionCode,
  NOT_PROVIDED,
  priorAuthStatus,
  referenceParts,
  reviewCodeOf,
  validityPeriod,
  withCode,
} from "@/lib/member-record";
import { ResourceRef } from "./fhir-details";
import { ReferenceName } from "./record-source";

const PDEX = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition";

function utilization(total: ExplanationOfBenefitTotal) {
  return total.extension?.find(
    (e) => e.url === `${PDEX}/PriorAuthorizationUtilization`,
  )?.valueQuantity?.value;
}

function Block({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function PartyField({
  label,
  reference,
}: {
  label: string;
  reference?: Reference;
}) {
  if (!reference) return null;
  return (
    <Detail label={label}>
      <ReferenceName reference={reference} />
    </Detail>
  );
}

export function PriorAuthDetail({ id }: { id: string }) {
  const { data: eob, isLoading, isError, error } = usePriorAuthorization(id);

  if (isLoading) {
    return <LoadingLine className="p-6" />;
  }

  if (isError || !eob) {
    return (
      <div className="p-6 space-y-3">
        <QueryError
          error={
            error?.status === 404
              ? new Error("Prior authorization not found")
              : (error ?? new Error())
          }
          fallback="Failed to load the prior authorization"
        />
        <Link
          to="/patient/prior-authorizations"
          className="text-primary hover:underline"
        >
          Back to prior authorizations
        </Link>
      </div>
    );
  }

  const status = priorAuthStatus(eob);
  const denied = status.label === "Denied";
  const requestReasons = denialReasons(eob.adjudication);
  const itemHasReason = (eob.item ?? []).some(
    (item) => denialReasons(item.adjudication).length > 0,
  );
  const documents = (eob.supportingInfo ?? []).filter(
    (info) =>
      referenceParts(info.valueReference?.reference)?.type ===
      "DocumentReference",
  );
  const period = validityPeriod(eob);
  const number = authorizationNumber(eob);
  const reviewCode = reviewCodeOf(eob);

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h2>Prior authorization</h2>
          <ResourceRef resource={eob} />
        </div>
        <Link
          to="/patient/prior-authorizations"
          className="text-sm text-primary hover:underline"
        >
          Back to prior authorizations
        </Link>
      </div>

      <Block title="Status">
        <div className="flex items-center gap-2 text-sm">
          <Badge>{status.label || NOT_PROVIDED}</Badge>
          {status.payerText && (
            <span className="text-muted-foreground">{status.payerText}</span>
          )}
        </div>
        <DetailList>
          {eob.use && (
            <Detail label="use" mono>
              {eob.use}
            </Detail>
          )}
          {eob.status && (
            <Detail label="status" mono>
              {eob.status}
            </Detail>
          )}
          {eob.outcome && (
            <Detail label="outcome" mono>
              {eob.outcome}
            </Detail>
          )}
          {reviewCode && (
            <Detail label="review action code">{reviewCode}</Detail>
          )}
        </DetailList>
      </Block>

      {number && (
        <Block title="Authorization number">
          <p className="text-sm">{number}</p>
        </Block>
      )}

      <Block title="Dates">
        <DetailList>
          <Detail label="Requested">{formatClinicalDate(eob.created)}</Detail>
          <Detail label="Decided">
            {formatClinicalDate(decisionDate(eob)) || NOT_PROVIDED}
          </Detail>
          <Detail label="Valid from">
            {formatClinicalDate(period?.start) || NOT_PROVIDED}
          </Detail>
          <Detail label="Valid to">
            {formatClinicalDate(period?.end) || NOT_PROVIDED}
          </Detail>
        </DetailList>
      </Block>

      <Block title="Parties">
        <DetailList>
          <PartyField label="Patient" reference={eob.patient} />
          <PartyField label="Health plan" reference={eob.insurer} />
          <PartyField label="Requesting provider" reference={eob.provider} />
          <PartyField label="Facility" reference={eob.facility} />
          {eob.careTeam?.map((member) => (
            <PartyField
              key={member.sequence}
              label="Care team"
              reference={member.provider}
            />
          ))}
          {eob.insurance?.map((entry, index) => (
            <PartyField
              key={entry.coverage?.reference ?? index}
              label="Coverage"
              reference={entry.coverage}
            />
          ))}
        </DetailList>
      </Block>

      <Block title="Items">
        <ClinicalTable
          keyExtractor={(item) => item.sequence}
          data={eob.item ?? []}
          emptyMessage="No items."
          columns={[
            {
              header: "Type of service",
              accessor: (item) => codedText(item.category),
            },
            {
              header: "Service",
              accessor: (item) => codedText(item.productOrService),
            },
            {
              header: "Units approved",
              accessor: (item) =>
                adjudicationValue(item.adjudication, "allowedunits") ??
                NOT_PROVIDED,
            },
            {
              header: "Units used",
              accessor: (item) =>
                adjudicationValue(item.adjudication, "consumedunits") ??
                NOT_PROVIDED,
            },
            {
              header: "Decision",
              accessor: (item) =>
                withCode(itemDecision(item), itemDecisionCode(item)),
            },
            {
              header: "Reason of the denial",
              accessor: (item) => {
                const reasons = denialReasons(item.adjudication);
                if (reasons.length === 0) {
                  return itemDecision(item) === "Denied" ? NOT_PROVIDED : "";
                }
                return reasons.map(codedText).join(", ");
              },
            },
          ]}
        />
      </Block>

      {(eob.total?.length ?? 0) > 0 && (
        <Block title="Totals">
          <ClinicalTable
            keyExtractor={(_, index) => index}
            data={eob.total ?? []}
            columns={[
              {
                header: "Category",
                accessor: (total) => codedText(total.category),
              },
              {
                header: "Amount",
                accessor: (total) =>
                  [total.amount?.value, total.amount?.currency]
                    .filter((part) => part !== undefined)
                    .join(" "),
              },
              {
                header: "Units used",
                accessor: (total) => utilization(total) ?? NOT_PROVIDED,
              },
            ]}
          />
        </Block>
      )}

      {(requestReasons.length > 0 || (denied && !itemHasReason)) && (
        <Block title="Reason of the denial">
          <p className="text-sm">
            {requestReasons.length > 0
              ? requestReasons.map(codedText).join(", ")
              : NOT_PROVIDED}
          </p>
        </Block>
      )}

      {documents.length > 0 && (
        <Block title="Documents">
          <ul className="space-y-1 text-sm">
            {documents.map((info) => (
              <li key={info.sequence}>
                {withCode(
                  info.valueReference?.display ||
                    info.valueReference?.reference,
                  info.valueReference?.reference,
                )}
              </li>
            ))}
          </ul>
        </Block>
      )}
    </div>
  );
}
