import { createFileRoute, Navigate, Outlet } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useFhirServer } from "@/hooks/use-fhir-server";
import { useProviderScenario } from "@/hooks/use-member";
import { hasStoredScenarios, useOpenScenario } from "@/hooks/use-open-scenario";

export const Route = createFileRoute("/provider")({
  component: ProviderLayout,
});

function ProviderLayout() {
  const { provider, signedIn, isLoading } = useProviderScenario();
  const { serverUrl } = useFhirServer();
  const { setOpenScenario } = useOpenScenario();
  // The URL names the persona, so a tab that never stored a scenario takes
  // Provider Access once at mount. A remount after a server change or after
  // "Leave scenario" must redirect, so those cases do not adopt.
  const [adoptFor, setAdoptFor] = useState<string | undefined>(() =>
    hasStoredScenarios() ? undefined : serverUrl,
  );
  const adopting = adoptFor === serverUrl && !signedIn;

  useEffect(() => {
    if (adopting && !isLoading) {
      setAdoptFor(undefined);
      setOpenScenario({ scenario: "provider" });
    }
  }, [adopting, isLoading, setOpenScenario]);

  if (isLoading) return null;
  if (adopting) return null;
  // A scenario belongs to one server, so a change of the server can leave
  // these pages with no provider scenario
  if (!provider) return <Navigate to="/" replace />;
  return <Outlet />;
}
