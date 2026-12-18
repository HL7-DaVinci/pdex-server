import type { Consent, Coverage, Organization, Reference } from "fhir/r4";
import { useId, useState } from "react";
import { ClinicalTable } from "@/components/clinical-table";
import { QueryError } from "@/components/query-error";
import { TablePagination } from "@/components/table-pagination";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useFhirServer } from "@/hooks/use-fhir-server";
import {
  useConsents,
  useOrganization,
  useReferenceName,
  useSavePayerToPayerConsent,
} from "@/hooks/use-member-api";
import { usePagedSearch } from "@/hooks/use-paged-search";
import { formatClinicalDate, formatInstant } from "@/lib/clinical-formatters";
import {
  activePayerToPayerConsent,
  buildPayerToPayerConsent,
  type DataScope,
  endPayerToPayer,
  formatPeriod,
  localDateString,
  namesOrganization,
  type OrganizationTarget,
  organizationPayor,
  payerToPayerState,
} from "@/lib/member-record";
import { ConsentTable } from "./consent-table";
import { ResourceRef } from "./fhir-details";
import { ReferenceName } from "./record-source";

const SCOPE_TEXT: Record<DataScope, string> = {
  regular: "non-sensitive data only",
  sensitive: "all data",
};

type SaveMutation = ReturnType<typeof useSavePayerToPayerConsent>;

function oneYearAfter(date: Date): string {
  const later = new Date(date);
  later.setFullYear(later.getFullYear() + 1);
  return localDateString(later);
}

function usePriorPlan(
  coverage: Coverage,
  consents: Consent[] | undefined,
  current: OrganizationTarget,
) {
  const { serverUrl } = useFhirServer();
  const payorReference = organizationPayor(coverage);
  const organization = useOrganization(payorReference).data ?? undefined;
  const now = new Date();
  const consent = activePayerToPayerConsent(
    consents ?? [],
    { reference: payorReference?.reference, organization, serverUrl },
    current,
    now,
  );
  return { organization, consent, state: payerToPayerState(consent, now) };
}

function stateText(state: ReturnType<typeof payerToPayerState>) {
  if (!state.on) return "off";
  const until = state.until ? ` until ${formatClinicalDate(state.until)}` : "";
  const scope = state.scope
    ? `, ${SCOPE_TEXT[state.scope]} (${state.scope})`
    : "";
  return `on${until}${scope}`;
}

function PlanState({
  coverage,
  consents,
  current,
}: {
  coverage: Coverage;
  consents?: Consent[];
  current: OrganizationTarget;
}) {
  const { state } = usePriorPlan(coverage, consents, current);
  return stateText(state);
}

function PlanConsent({
  coverage,
  consents,
  current,
}: {
  coverage: Coverage;
  consents?: Consent[];
  current: OrganizationTarget;
}) {
  const { consent } = usePriorPlan(coverage, consents, current);
  return consent ? <ResourceRef resource={consent} idOnly /> : null;
}

function PlanAction({
  coverage,
  consents,
  memberId,
  planReference,
  currentPayer,
  save,
}: {
  coverage: Coverage;
  consents?: Consent[];
  memberId: string;
  planReference?: string;
  currentPayer?: Organization;
  save: SaveMutation;
}) {
  const { organization, consent, state } = usePriorPlan(coverage, consents, {
    reference: planReference,
    organization: currentPayer,
  });
  const payerName = useReferenceName(
    organizationPayor(coverage) ?? coverage.payor?.[0],
  );
  const [isOpen, setIsOpen] = useState(false);
  const [kind, setKind] = useState<"opt-in" | "end">("opt-in");
  const [scope, setScope] = useState<DataScope>("sensitive");
  const [end, setEnd] = useState("");
  const scopeLabelId = useId();
  const endId = useId();

  const canOptIn = !!organization && !!currentPayer && !!consents;
  const endIsInvalid =
    !/^\d{4}-\d{2}-\d{2}$/.test(end) || end < localDateString(new Date());

  const openDialog = (next: "opt-in" | "end") => {
    save.reset();
    setScope("sensitive");
    setEnd(oneYearAfter(new Date()));
    setKind(next);
    setIsOpen(true);
  };

  const confirm = () => {
    const now = new Date();
    let record: Consent;
    if (kind === "end") {
      if (!consent) return;
      record = endPayerToPayer(consent, now);
    } else {
      if (!organization || !currentPayer) return;
      record = buildPayerToPayerConsent({
        memberId,
        priorPayer: organization,
        currentPayer,
        scope,
        end,
        now,
        sourceId: crypto.randomUUID(),
      });
    }
    save.mutate(record, { onSettled: () => setIsOpen(false) });
  };

  return (
    <>
      {state.on ? (
        <Button
          size="sm"
          disabled={save.isPending}
          onClick={() => openDialog("end")}
        >
          End opt-in
        </Button>
      ) : (
        <Button
          size="sm"
          disabled={!canOptIn || save.isPending}
          onClick={() => openDialog("opt-in")}
        >
          Opt in
        </Button>
      )}
      <Dialog
        open={isOpen}
        onOpenChange={(next) => {
          if (!next && !save.isPending) setIsOpen(false);
        }}
      >
        <DialogContent>
          {kind === "end" ? (
            <DialogHeader>
              <DialogTitle>End the opt-in?</DialogTitle>
              <DialogDescription>
                {`The health plan will no longer be permitted to retrieve the health data of the patient from ${payerName}.`}
              </DialogDescription>
            </DialogHeader>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Opt in to payer-to-payer exchange?</DialogTitle>
                <DialogDescription>
                  {`The health plan will be permitted to retrieve the health data of the patient from ${payerName}.`}
                </DialogDescription>
              </DialogHeader>
              <Label id={scopeLabelId}>Scope of data</Label>
              <RadioGroup
                aria-labelledby={scopeLabelId}
                value={scope}
                onValueChange={(value) => setScope(value as DataScope)}
              >
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="regular" id={`${endId}-regular`} />
                  <Label htmlFor={`${endId}-regular`}>
                    Non-sensitive data only (regular)
                  </Label>
                </div>
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="sensitive" id={`${endId}-sensitive`} />
                  <Label htmlFor={`${endId}-sensitive`}>
                    All data (sensitive)
                  </Label>
                </div>
              </RadioGroup>
              <Label htmlFor={endId}>End date</Label>
              <Input
                id={endId}
                type="date"
                min={localDateString(new Date())}
                value={end}
                onChange={(event) => setEnd(event.target.value)}
              />
            </>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button
              disabled={save.isPending || (kind === "opt-in" && endIsInvalid)}
              onClick={confirm}
            >
              {kind === "end" ? "End opt-in" : "Opt in"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function PayerToPayer({
  memberId,
  plan,
}: {
  memberId: string;
  plan: Reference | null;
}) {
  const headingId = useId();
  const consents = useConsents(memberId);
  const currentPayer = useOrganization(plan ?? undefined);
  const save = useSavePayerToPayerConsent(memberId);
  const { serverUrl } = useFhirServer();
  const { records, isLoading, isError, error, pagination } =
    usePagedSearch<Coverage>("Coverage", { patient: memberId });
  const current: OrganizationTarget = {
    reference: plan?.reference,
    organization: currentPayer.data ?? undefined,
    serverUrl,
  };
  const isSelected = (coverage: Coverage) =>
    namesOrganization(organizationPayor(coverage), {
      reference: plan?.reference,
      serverUrl,
    });

  return (
    <section
      aria-labelledby={headingId}
      className="mt-12 space-y-4 border-t-2 pt-6"
    >
      <h3 id={headingId} className="text-sm font-semibold">
        Payer-to-payer exchange (opt-in)
      </h3>
      <p className="text-sm">
        Retrieval of data from another plan is off unless the patient opts in.
      </p>
      <p className="text-sm">
        The period of a plan is the time of coverage. The period of an opt-in is
        the time in which the health plan can retrieve the data.
      </p>
      {!plan && (
        <p className="text-sm text-destructive">
          No health plan found for this member
        </p>
      )}
      <h4 className="text-sm font-medium text-muted-foreground">
        Plans (Coverage)
      </h4>
      {isError ? (
        <QueryError error={error} fallback="Failed to load plans" />
      ) : (
        <>
          <ClinicalTable
            loading={isLoading}
            data={records}
            keyExtractor={(coverage, index) => coverage.id ?? index}
            emptyMessage="No Coverage on record."
            columns={[
              {
                header: "ID",
                accessor: (coverage) => (
                  <ResourceRef resource={coverage} idOnly />
                ),
              },
              {
                header: "Payer",
                accessor: (coverage) => (
                  <ReferenceName
                    reference={
                      organizationPayor(coverage) ?? coverage.payor?.[0]
                    }
                  />
                ),
              },
              {
                header: "Member ID",
                accessor: (coverage) => coverage.subscriberId,
              },
              { header: "Status", accessor: (coverage) => coverage.status },
              {
                header: "Period",
                accessor: (coverage) => formatPeriod(coverage.period),
              },
              {
                header: "Last updated",
                accessor: (coverage) =>
                  formatInstant(coverage.meta?.lastUpdated),
              },
              {
                header: "State",
                accessor: (coverage) =>
                  isSelected(coverage) ? (
                    "selected health plan"
                  ) : (
                    <PlanState
                      coverage={coverage}
                      consents={consents.data}
                      current={current}
                    />
                  ),
              },
              {
                header: "Consent",
                accessor: (coverage) =>
                  isSelected(coverage) ? null : (
                    <PlanConsent
                      coverage={coverage}
                      consents={consents.data}
                      current={current}
                    />
                  ),
              },
              {
                header: "Action",
                accessor: (coverage) =>
                  isSelected(coverage) ? null : (
                    <PlanAction
                      coverage={coverage}
                      consents={consents.data}
                      memberId={memberId}
                      planReference={plan?.reference}
                      currentPayer={currentPayer.data ?? undefined}
                      save={save}
                    />
                  ),
              },
            ]}
          />
          <TablePagination {...pagination} />
        </>
      )}
      <h4 className="text-sm font-medium text-muted-foreground">
        Opt-in records (Consent)
      </h4>
      <ConsentTable
        memberId={memberId}
        purpose="payer-to-payer"
        plan={plan}
        emptyMessage="No opt-in on record."
      />
      <QueryError error={save.error} />
    </section>
  );
}
