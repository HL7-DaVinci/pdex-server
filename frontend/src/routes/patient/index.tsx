import { createFileRoute } from "@tanstack/react-router";
import { PatientRecord } from "@/components/member/patient-record";
import { useMemberId } from "@/hooks/use-member";

export const Route = createFileRoute("/patient/")({
  component: PatientRecordPage,
});

function PatientRecordPage() {
  const { memberId } = useMemberId();
  return memberId ? <PatientRecord memberId={memberId} /> : null;
}
