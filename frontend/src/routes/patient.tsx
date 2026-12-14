import {
  createFileRoute,
  Navigate,
  Outlet,
  retainSearchParams,
} from "@tanstack/react-router";
import { MemberHeader } from "@/components/member/member-header";
import { useMemberId } from "@/hooks/use-member";
import { useMemberPlan } from "@/hooks/use-member-plan";

export const Route = createFileRoute("/patient")({
  validateSearch: (search: Record<string, unknown>): { plan?: string } =>
    typeof search.plan === "string" ? { plan: search.plan } : {},
  search: { middlewares: [retainSearchParams(["plan"])] },
  component: MemberLayout,
});

function MemberLayout() {
  const { memberId, isLoading } = useMemberId();
  if (isLoading) return null;
  // A member belongs to one server, so a change of the server can leave these
  // pages with no member
  if (!memberId) return <Navigate to="/" replace />;
  return <MemberPages memberId={memberId} />;
}

function MemberPages({ memberId }: { memberId: string }) {
  const { coverages, plans, plan, setPlan } = useMemberPlan(memberId);
  return (
    <div>
      <MemberHeader
        memberId={memberId}
        coverages={coverages}
        plans={plans}
        plan={plan}
        onPlanChange={setPlan}
      />
      <Outlet />
    </div>
  );
}
