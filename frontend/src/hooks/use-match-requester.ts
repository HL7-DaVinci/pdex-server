import { useQuery } from "@tanstack/react-query";
import { useSignInStatus } from "@/components/sign-in-section";
import {
  defaultB2bObject,
  isB2bObject,
  npiFromIdentifier,
  requesterOptions,
} from "@/lib/b2b-token";
import { getPeople } from "@/lib/sign-in";

export interface MatchRequester {
  /** True until the values below are settled. */
  loading: boolean;
  /** True until `key` is settled. `key` does not wait for the people list. */
  keyLoading: boolean;
  /** The `organization_id` of the requester, or an empty string when the session has none. */
  key: string;
  practitionerNpi: string;
  organizationNpi: string;
}

/**
 * The requester of the session. It is the `hl7-b2b` object that the token was
 * requested with. A session with no object, on the server of this app with
 * the people list, takes the default requester of the card.
 */
export function useMatchRequester(serverUrl: string): MatchRequester {
  const { server, query: status } = useSignInStatus(serverUrl);
  const statusLoading = server !== undefined && status.isPending;
  const sent = status.data?.hl7B2b;
  // A failed status read says nothing about the requester, so it gets no default
  const needPeople =
    status.isSuccess &&
    !isB2bObject(sent) &&
    server === "/fhir" &&
    window.APP_CONFIG?.login?.people === true;
  const people = useQuery({
    queryKey: ["auth", "people"],
    queryFn: getPeople,
    enabled: needPeople,
  });
  const loading = statusLoading || (needPeople && people.isPending);

  // The cache of the own server must not reach another server
  const object = isB2bObject(sent)
    ? sent
    : needPeople && people.data
      ? defaultB2bObject(requesterOptions(people.data))
      : {};
  return {
    loading,
    keyLoading: statusLoading,
    key:
      isB2bObject(sent) && typeof sent.organization_id === "string"
        ? sent.organization_id
        : "",
    practitionerNpi: npiFromIdentifier(object.subject_id),
    organizationNpi: npiFromIdentifier(object.organization_id),
  };
}
