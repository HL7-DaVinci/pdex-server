import { Navigate, Outlet } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useFhirServer } from "@/hooks/use-fhir-server";
import { useB2bScenario } from "@/hooks/use-member";
import { hasStoredScenarios, useOpenScenario } from "@/hooks/use-open-scenario";
import type { B2bScenario } from "@/lib/sign-in";

/** The pages of one B2B scenario. Else the start page shows. */
export function ScenarioLayout({ scenario }: { scenario: B2bScenario }) {
  const { active, signedIn, isLoading } = useB2bScenario(scenario);
  const { serverUrl } = useFhirServer();
  const { setOpenScenario } = useOpenScenario();
  // The URL names the persona, so a tab that never stored a scenario takes
  // it once at mount. A remount after a server change or after
  // "Leave scenario" must redirect, so those cases do not adopt.
  const [adoptFor, setAdoptFor] = useState<string | undefined>(() =>
    hasStoredScenarios() ? undefined : serverUrl,
  );
  const adopting = adoptFor === serverUrl && !signedIn;

  useEffect(() => {
    if (adopting && !isLoading) {
      setAdoptFor(undefined);
      setOpenScenario({ scenario });
    }
  }, [adopting, isLoading, scenario, setOpenScenario]);

  if (isLoading) return null;
  if (adopting) return null;
  // A scenario belongs to one server, so a change of the server can leave
  // these pages with no matching scenario
  if (!active) return <Navigate to="/" replace />;
  return <Outlet />;
}
