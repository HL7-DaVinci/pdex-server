import { Link } from "@tanstack/react-router";
import type { ExplanationOfBenefitTotal, Reference } from "fhir/r4";
import { ClinicalTable } from "@/components/clinical-table";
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
  priorAuthStatus,
  referenceParts,
  reviewCodeOf,
  validityPeriod,
  withCode,
} from "@/lib/member-record";
import { ResourceRef } from "./fhir-details";
import { ReferenceName } from "./record-source";

const NOT_PROVIDED = "Not provided";
const PDEX = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition";

function utilization(total: ExplanationOfBenefitTotal) {
  return total.extension?.find(
    (e) => e.url === `${PDEX}/PriorAuthorizationUtilization`,
  )?.valueQuantity?.value;
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex gap-2">
      <dt className="w-40 shrink-0 text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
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
      <h3 className="text-sm font-semibold">{title}</h3>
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
    <Field label={label}>
      <ReferenceName reference={reference} />
    </Field>
  );
}

export function PriorAuthDetail({ id }: { id: string }) {
  const { data: eob, isLoading, isError, error } = usePriorAuthorization(id);

  if (isLoading) {
    return (
      <p role="status" className="p-6 text-sm">
        Loading
      </p>
    );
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
          <h2 className="text-base font-semibold">Prior authorization</h2>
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
        <dl className="space-y-1 text-sm">
          {eob.use && <Field label="use">{eob.use}</Field>}
          {eob.status && <Field label="status">{eob.status}</Field>}
          {eob.outcome && <Field label="outcome">{eob.outcome}</Field>}
          {reviewCode && <Field label="review action code">{reviewCode}</Field>}
        </dl>
      </Block>

      {number && (
        <Block title="Authorization number">
          <p className="text-sm">{number}</p>
        </Block>
      )}

      <Block title="Dates">
        <dl className="space-y-1 text-sm">
          <Field label="Requested">{formatClinicalDate(eob.created)}</Field>
          <Field label="Decided">
            {formatClinicalDate(decisionDate(eob)) || NOT_PROVIDED}
          </Field>
          <Field label="Valid from">
            {formatClinicalDate(period?.start) || NOT_PROVIDED}
          </Field>
          <Field label="Valid to">
            {formatClinicalDate(period?.end) || NOT_PROVIDED}
          </Field>
        </dl>
      </Block>

      <Block title="Parties">
        <dl className="space-y-1 text-sm">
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
        </dl>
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
