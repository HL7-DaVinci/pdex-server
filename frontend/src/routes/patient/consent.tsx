import { createFileRoute } from "@tanstack/react-router";
import { PatientConsent } from "@/components/member/patient-consent";
import { QueryError } from "@/components/query-error";
import { useMemberId } from "@/hooks/use-member";
import { useMemberPlan } from "@/hooks/use-member-plan";

export const Route = createFileRoute("/patient/consent")({
  component: ConsentPage,
});

function ConsentPage() {
  const { memberId } = useMemberId();
  return memberId ? <ConsentWithPlan memberId={memberId} /> : null;
}

function ConsentWithPlan({ memberId }: { memberId: string }) {
  const { plan, isSuccess, error } = useMemberPlan(memberId);
  return (
    <>
      {isSuccess && <PatientConsent memberId={memberId} plan={plan} />}
      <QueryError error={error} />
    </>
  );
}
