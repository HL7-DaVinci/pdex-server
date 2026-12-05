import { createFileRoute } from "@tanstack/react-router";
import { PriorAuthList } from "@/components/member/prior-auth-list";
import { useMemberId } from "@/hooks/use-member";

export const Route = createFileRoute("/patient/prior-authorizations/")({
  component: PriorAuthListPage,
});

function PriorAuthListPage() {
  const { memberId } = useMemberId();
  return memberId ? <PriorAuthList memberId={memberId} /> : null;
}
