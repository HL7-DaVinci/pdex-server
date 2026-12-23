import { type QueryMeta, useQuery } from "@tanstack/react-query";
import type { Bundle, Patient } from "fhir/r4";
import { type FhirError, fhirFetch } from "./use-fhir-api";
import { useFhirServer } from "./use-fhir-server";

// A FHIR id cannot hold "=", so this key never matches the key of a Patient read
export function patientCountKey(serverUrl: string) {
  return ["fhir", "Patient", "_summary=count", serverUrl];
}

/**
 * True when the server answers 401 to a small Patient count request. Each
 * other outcome gives false. The query never fails, so its data stays during
 * a refetch. When `enabled` is false, the hook does not send the request.
 */
export function useRequiresAuthorization(enabled = true) {
  const { serverUrl } = useFhirServer();

  return useQuery({
    queryKey: patientCountKey(serverUrl),
    queryFn: () =>
      fhirFetch<Bundle>(`${serverUrl}/Patient?_summary=count`).then(
        () => false,
        (error: FhirError) => error.status === 401,
      ),
    enabled: enabled && !!serverUrl,
  });
}

export function usePatient(patientId: string, meta?: QueryMeta) {
  const { serverUrl } = useFhirServer();

  return useQuery({
    queryKey: ["fhir", "Patient", patientId, serverUrl],
    queryFn: () => fhirFetch<Patient>(`${serverUrl}/Patient/${patientId}`),
    staleTime: 60 * 1000,
    enabled: !!serverUrl && !!patientId,
    meta,
  });
}
