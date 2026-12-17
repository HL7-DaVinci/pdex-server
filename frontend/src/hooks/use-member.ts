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
    memberId: status?.signedIn
      ? status.patient
      : openScenario?.scenario === "patient"
        ? openScenario.memberId
        : undefined,
    isLoading: server !== undefined && query.isPending,
  };
}

/**
 * `provider` is true while nobody is signed in and the open scenario of the
 * selected server is Provider Access. `signedIn` is true while somebody is.
 */
export function useProviderScenario(): {
  provider: boolean;
  signedIn: boolean;
  isLoading: boolean;
} {
  const { serverUrl } = useFhirServer();
  const { server, query } = useSignInStatus(serverUrl);
  const { openScenario } = useOpenScenario();
  const signedIn = query.data?.signedIn === true;
  return {
    provider: !signedIn && openScenario?.scenario === "provider",
    signedIn,
    isLoading: server !== undefined && query.isPending,
  };
}
