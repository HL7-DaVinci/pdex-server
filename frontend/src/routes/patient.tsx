import {
  createFileRoute,
  Link,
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
  if (!memberId) return <NoMember />;
  return <MemberPages memberId={memberId} />;
}

function NoMember() {
  return (
    <div className="max-w-lg pt-16 px-6">
      <p className="text-muted-foreground">
        This area needs a member of the Patient Access scenario
      </p>
      <Link to="/" className="mt-4 inline-block text-primary hover:underline">
        Back to the start page
      </Link>
    </div>
  );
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
