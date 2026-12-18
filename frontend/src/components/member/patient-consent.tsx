import type { Reference } from "fhir/r4";
import { useId, useState } from "react";
import { QueryError } from "@/components/query-error";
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
import { useFhirServer } from "@/hooks/use-fhir-server";
import {
  useConsents,
  useCreateConsent,
  useOrganization,
} from "@/hooks/use-member-api";
import { formatClinicalDate } from "@/lib/clinical-formatters";
import { sharingState } from "@/lib/member-record";
import { ConsentTable } from "./consent-table";
import { PayerToPayer } from "./payer-to-payer";

export function PatientConsent({
  memberId,
  plan,
}: {
  memberId: string;
  plan: Reference | null;
}) {
  const consents = useConsents(memberId);
  const createConsent = useCreateConsent(memberId);
  const organization = useOrganization(plan ?? undefined);
  const { serverUrl } = useFhirServer();
  const providerHeadingId = useId();
  const [pendingChoice, setPendingChoice] = useState<"deny" | "permit" | null>(
    null,
  );

  const ready = consents.isSuccess && !organization.isLoading;
  const { sharing, since } = sharingState(consents.data ?? [], {
    reference: plan?.reference,
    organization: organization.data ?? undefined,
    serverUrl,
  });
  const actionLabel = (type: "deny" | "permit") =>
    type === "deny" ? "Stop sharing" : "Start sharing again";
  const currentChoice = sharing ? "deny" : "permit";
  const dialogChoice = pendingChoice ?? currentChoice;

  const confirm = () => {
    if (!plan || !pendingChoice) return;
    createConsent.mutate(
      { type: pendingChoice, payer: plan },
      { onSettled: () => setPendingChoice(null) },
    );
  };

  return (
    <div className="p-6 space-y-4">
      <h2 className="text-base font-semibold">Consent</h2>
      <section
        aria-labelledby={providerHeadingId}
        className="space-y-4 border-t-2 pt-6"
      >
        <h3 id={providerHeadingId} className="text-sm font-semibold">
          Provider access (opt-out)
        </h3>
        <p className="text-sm">
          Sharing of data with in-network providers who treat the patient is on
          unless the patient opts out.
        </p>

        <QueryError error={consents.error} />

        {ready && (
          <>
            {plan ? (
              <p className="text-sm font-medium">
                {`Sharing with providers is currently ${sharing ? "on" : "off"}`}
                {since && ` (choice of ${formatClinicalDate(since)})`}
              </p>
            ) : (
              <p className="text-sm text-destructive">
                No health plan found for this member
              </p>
            )}
            <Button
              disabled={!plan || createConsent.isPending}
              onClick={() => {
                createConsent.reset();
                setPendingChoice(currentChoice);
              }}
            >
              {actionLabel(currentChoice)}
            </Button>
            <QueryError error={createConsent.error} />
          </>
        )}

        <h4 className="text-sm font-medium text-muted-foreground">
          Provider access records (Consent)
        </h4>
        <ConsentTable
          memberId={memberId}
          purpose="provider-access"
          plan={plan}
          emptyMessage="No choices on record. Sharing is on."
        />
      </section>

      <PayerToPayer memberId={memberId} plan={plan} />

      <Dialog
        open={pendingChoice !== null}
        onOpenChange={(open) => {
          if (!open && !createConsent.isPending) setPendingChoice(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{actionLabel(dialogChoice)}?</DialogTitle>
            <DialogDescription>
              {dialogChoice === "deny"
                ? "The health plan will stop sharing the health data of the patient with providers."
                : "The health plan will share the health data of the patient with providers again."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button disabled={createConsent.isPending} onClick={confirm}>
              {actionLabel(dialogChoice)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
