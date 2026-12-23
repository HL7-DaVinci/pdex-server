import { createFileRoute, Navigate } from "@tanstack/react-router";
import {
  OpenB2bStart,
  OpenPatientPicker,
  ScenarioChooser,
} from "@/components/scenario-chooser";
import { useSignInRequired } from "@/components/sign-in-gate";
import { useSignInStatus } from "@/components/sign-in-section";
import { useFhirServer } from "@/hooks/use-fhir-server";
import { useB2bScenario, useMemberId } from "@/hooks/use-member";

export const Route = createFileRoute("/")({
  component: StartPage,
});

function StartPage() {
  const { serverUrl } = useFhirServer();
  const { memberId, isLoading } = useMemberId();
  const { active: provider } = useB2bScenario("provider");
  const { active: payer } = useB2bScenario("payer");
  const { query: statusQuery } = useSignInStatus(serverUrl);
  // After a sign-out, the router shows this route before the gate shows the
  // sign-in page, and the patient select must not send a request with no token
  const signInRequired = useSignInRequired();

  if (isLoading || signInRequired !== false) return null;
  if (memberId) return <Navigate to="/patient" replace />;
  if (provider) return <Navigate to="/provider" replace />;
  if (payer) return <Navigate to="/payer" replace />;

  if (statusQuery.data?.signedIn) {
    return (
      <div className="p-6">
        <p className="text-sm text-muted-foreground">
          This sign-in names no patient, provider or payer. Sign out to select
          another scenario.
        </p>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-3 max-w-xl">
      <h2>Scenario</h2>
      <p className="text-sm text-muted-foreground">
        This FHIR server did not answer 401, so the app starts no sign-in.
      </p>
      <ScenarioChooser
        provider={<OpenB2bStart scenario="provider" />}
        payer={<OpenB2bStart scenario="payer" />}
      >
        <OpenPatientPicker key={serverUrl} />
      </ScenarioChooser>
    </div>
  );
}
