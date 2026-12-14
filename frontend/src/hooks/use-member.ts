import { useSignInStatus } from "@/components/sign-in-section";
import { useFhirServer } from "./use-fhir-server";
import { useOpenScenario } from "./use-open-scenario";

/**
 * `memberId` is the patient of the token while signed in. Else it is the
 * member of the open scenario of the selected server, if one is set.
 */
export function useMemberId(): {
  memberId: string | undefined;
  isLoading: boolean;
} {
  const { serverUrl } = useFhirServer();
  const { server, query } = useSignInStatus(serverUrl);
  const { openScenario } = useOpenScenario();
  const status = query.data;
  return {
    memberId: status?.signedIn ? status.patient : openScenario?.memberId,
    isLoading: server !== undefined && query.isPending,
  };
}
