import { createFileRoute } from "@tanstack/react-router";
import { PriorAuthDetail } from "@/components/member/prior-auth-detail";

export const Route = createFileRoute("/patient/prior-authorizations/$id")({
  component: PriorAuthDetailPage,
});

function PriorAuthDetailPage() {
  const { id } = Route.useParams();
  return <PriorAuthDetail id={id} />;
}
