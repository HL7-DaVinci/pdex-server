import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  Bundle,
  Consent,
  Coverage,
  ExplanationOfBenefit,
  FhirResource,
  HumanName,
  Organization,
  Reference,
} from "fhir/r4";
import { formatCodeableConcept } from "@/lib/clinical-formatters";
import {
  buildProviderConsent,
  coveragePlanName,
  isRelativeReference,
  referenceParts,
} from "@/lib/member-record";
import { type FhirError, fhirFetch, getPaginationLinks } from "./use-fhir-api";
import { useFhirServer } from "./use-fhir-server";

const MEMBER_PAGE_SIZE = "100";

function searchUrl(
  serverUrl: string,
  resourceType: string,
  params: Record<string, string>,
) {
  return `${serverUrl}/${resourceType}?${new URLSearchParams(params)}`;
}

function resourcesOf<T extends FhirResource>(
  bundle: Bundle,
  resourceType: T["resourceType"],
): T[] {
  return (bundle.entry ?? [])
    .map((entry) => entry.resource)
    .filter(
      (resource): resource is T => resource?.resourceType === resourceType,
    );
}

export async function searchAll<T extends FhirResource>(
  url: string,
  resourceType: T["resourceType"],
  init?: RequestInit,
): Promise<T[]> {
  const found: T[] = [];
  let next: string | undefined = url;
  while (next) {
    const page: Bundle = await fhirFetch<Bundle>(next, init);
    found.push(...resourcesOf<T>(page, resourceType));
    next = getPaginationLinks(page).next;
  }
  return found;
}

export function nameText(name: HumanName | undefined): string | undefined {
  if (!name) return undefined;
  return (
    name.text ||
    [...(name.given ?? []), name.family].filter(Boolean).join(" ") ||
    undefined
  );
}

function nameOfResource(resource: FhirResource): string | undefined {
  switch (resource.resourceType) {
    case "Organization":
    case "Location":
      return resource.name;
    case "PractitionerRole":
      return resource.practitioner?.display || resource.organization?.display;
    case "Practitioner":
    case "Patient":
      return nameText(resource.name?.[0]);
    case "Coverage":
      return coveragePlanName(resource);
    case "Medication":
      return formatCodeableConcept(resource.code) || undefined;
    default:
      return undefined;
  }
}

export function useReferenceName(
  reference: Reference | undefined,
): string | undefined {
  const { serverUrl } = useFhirServer();
  const target = reference?.reference;
  // Only a Type/id reference is read, so record data cannot send the browser to another host
  const readPath =
    target && !reference.display && isRelativeReference(target)
      ? target.split("/_history/")[0]
      : undefined;

  const { data } = useQuery({
    queryKey: ["fhir", "member", "name", serverUrl, readPath],
    queryFn: async () =>
      nameOfResource(
        await fhirFetch<FhirResource>(`${serverUrl}/${readPath}`),
      ) ?? null,
    staleTime: 5 * 60 * 1000,
    enabled: !!serverUrl && !!readPath,
  });

  return reference?.display || data || target;
}

export function usePriorAuthorization(
  id: string,
): UseQueryResult<ExplanationOfBenefit, FhirError> {
  const { serverUrl } = useFhirServer();

  return useQuery({
    queryKey: ["fhir", "member", "ExplanationOfBenefit", serverUrl, id],
    queryFn: () =>
      fhirFetch<ExplanationOfBenefit>(
        `${serverUrl}/ExplanationOfBenefit/${encodeURIComponent(id)}`,
      ),
    staleTime: 30 * 1000,
    enabled: !!serverUrl && !!id,
  });
}

function consentsKey(serverUrl: string, memberId: string) {
  return ["fhir", "member", "Consent", serverUrl, memberId];
}

function pagedConsentsKey(serverUrl: string) {
  return ["fhir", "search", serverUrl, "Consent"];
}

export function useConsents(
  memberId: string,
): UseQueryResult<Consent[], FhirError> {
  const { serverUrl } = useFhirServer();

  return useQuery({
    queryKey: consentsKey(serverUrl, memberId),
    queryFn: () =>
      searchAll<Consent>(
        searchUrl(serverUrl, "Consent", {
          patient: memberId,
          _count: MEMBER_PAGE_SIZE,
          _sort: "-_lastUpdated",
        }),
        "Consent",
        // The server caches an equal search for 60 seconds, which would hide a new choice
        { headers: { "Cache-Control": "no-cache" } },
      ),
    enabled: !!serverUrl && !!memberId,
  });
}

export function useMemberCoverages(
  memberId: string,
): UseQueryResult<Coverage[], FhirError> {
  const { serverUrl } = useFhirServer();

  return useQuery({
    queryKey: ["fhir", "member", "Coverage", serverUrl, memberId],
    queryFn: () =>
      searchAll<Coverage>(
        searchUrl(serverUrl, "Coverage", {
          patient: memberId,
          _count: MEMBER_PAGE_SIZE,
        }),
        "Coverage",
      ),
    staleTime: 60 * 1000,
    enabled: !!serverUrl && !!memberId,
  });
}

function writeConsent(serverUrl: string, consent: Consent): Promise<Consent> {
  return fhirFetch<Consent>(
    consent.id
      ? `${serverUrl}/Consent/${encodeURIComponent(consent.id)}`
      : `${serverUrl}/Consent`,
    {
      method: consent.id ? "PUT" : "POST",
      headers: {
        "Content-Type": "application/fhir+json",
        Prefer: "return=representation",
      },
      body: JSON.stringify(consent),
    },
  );
}

export function useCreateConsent(
  memberId: string,
): UseMutationResult<
  Consent,
  FhirError,
  { type: "deny" | "permit"; payer: Reference }
> {
  const { serverUrl } = useFhirServer();
  const queryClient = useQueryClient();
  const key = consentsKey(serverUrl, memberId);

  return useMutation({
    mutationFn: ({ type, payer }) =>
      writeConsent(
        serverUrl,
        buildProviderConsent(memberId, payer, type, new Date()),
      ),
    onSuccess: (created) => {
      queryClient.setQueryData<Consent[]>(key, (old) =>
        old ? [created, ...old] : old,
      );
      queryClient.invalidateQueries({ queryKey: key });
      queryClient.invalidateQueries({ queryKey: pagedConsentsKey(serverUrl) });
    },
  });
}

export function useOrganization(
  reference?: Reference,
): UseQueryResult<Organization | null, FhirError> {
  const { serverUrl } = useFhirServer();
  const target = reference?.reference;
  // Only a Type/id reference is read, so record data cannot send the browser to another host
  const parts =
    target && isRelativeReference(target) ? referenceParts(target) : undefined;
  const readPath =
    parts?.type === "Organization" ? `Organization/${parts.id}` : undefined;

  return useQuery({
    queryKey: ["fhir", "member", "Organization", serverUrl, readPath ?? null],
    queryFn: async () =>
      readPath
        ? await fhirFetch<Organization>(`${serverUrl}/${readPath}`)
        : null,
    staleTime: 5 * 60 * 1000,
    enabled: !!serverUrl && !!reference,
  });
}

export function useSavePayerToPayerConsent(
  memberId: string,
): UseMutationResult<Consent, FhirError, Consent> {
  const { serverUrl } = useFhirServer();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (consent) => writeConsent(serverUrl, consent),
    // The returned promise keeps the mutation pending until the list is fresh, so a second click cannot act on the old state
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: pagedConsentsKey(serverUrl) });
      return queryClient.invalidateQueries({
        queryKey: consentsKey(serverUrl, memberId),
      });
    },
  });
}
