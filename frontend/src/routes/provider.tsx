import { createFileRoute } from "@tanstack/react-router";
import { ScenarioLayout } from "@/components/scenario-layout";

export const Route = createFileRoute("/provider")({
  component: () => <ScenarioLayout scenario="provider" />,
});
