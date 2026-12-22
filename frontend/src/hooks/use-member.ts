import { useSignInStatus } from "@/components/sign-in-section";
import type { B2bScenario } from "@/lib/sign-in";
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
 * `active` is true while a B2B token of `scenario` is signed in, and while
 * nobody is signed in and the open scenario of the selected server is that one.
 * `signedIn` is true while somebody is.
 */
export function useB2bScenario(scenario: B2bScenario): {
  active: boolean;
  signedIn: boolean;
  isLoading: boolean;
} {
  const { serverUrl } = useFhirServer();
  const { server, query } = useSignInStatus(serverUrl);
  const { openScenario } = useOpenScenario();
  const signedIn = query.data?.signedIn === true;
  return {
    active: signedIn
      ? query.data?.grant === "client_credentials" &&
        (query.data.scenario ?? "provider") === scenario
      : openScenario?.scenario === scenario,
    signedIn,
    isLoading: server !== undefined && query.isPending,
  };
}
