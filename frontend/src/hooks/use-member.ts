import { useSignInStatus } from "@/components/sign-in-section";
import { useFhirServer } from "./use-fhir-server";

/** `memberId` is undefined when nobody is signed in, or when the token names no patient. */
export function useMemberId(): {
  memberId: string | undefined;
  isLoading: boolean;
} {
  const { serverUrl } = useFhirServer();
  const { server, query } = useSignInStatus(serverUrl);
  const status = query.data;
  return {
    memberId: status?.signedIn ? status.patient : undefined,
    isLoading: server !== undefined && query.isPending,
  };
}
