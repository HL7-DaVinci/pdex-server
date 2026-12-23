import {
  useIsMutating,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  FhirResource,
  Group,
  Organization,
  Practitioner,
  PractitionerRole,
  Reference,
} from "fhir/r4";
import { nameText } from "@/lib/clinical-formatters";
import { isRelativeReference, referenceParts } from "@/lib/member-record";
import { NPI_SYSTEM } from "@/lib/provider-match";
import {
  listedProviders,
  listMember,
  newList,
  TREATMENT_RELATIONSHIP_PROFILE,
} from "@/lib/treatment-relationship";
import { type FhirError, fhirFetch, fhirRequest } from "./use-fhir-api";
import { useFhirServer } from "./use-fhir-server";
import { searchAll } from "./use-member-api";

/** Our server caches an equal search for 60 seconds, which would hide a change. */
export const NO_CACHE = { "Cache-Control": "no-cache" };
const WRITE_KEY = ["fhir", "treatment-list", "write"];
const WRITE_HEADERS = {
  "Content-Type": "application/fhir+json",
  Prefer: "return=representation",
};

/** Each NPI of the resource, because the match counts each one. */
export function npisOf(resource: {
  identifier?: { system?: string; value?: string }[];
}): string[] {
  return (resource.identifier ?? []).flatMap((entry) =>
    entry.system === NPI_SYSTEM && entry.value ? [entry.value] : [],
  );
}

export function npiText(resource: Parameters<typeof npisOf>[0]): string {
  return npisOf(resource).join(", ") || "No NPI";
}

/** True while a list is saved or created. */
export function useListBusy(): boolean {
  return useIsMutating({ mutationKey: WRITE_KEY }) > 0;
}

/** `useListBusy` at the time of the call, for a second click before the next render. */
export function useIsListBusy(): () => boolean {
  const queryClient = useQueryClient();
  return () => queryClient.isMutating({ mutationKey: WRITE_KEY }) > 0;
}

/** Each payer Organization of the server. */
export function usePayers() {
  const { serverUrl } = useFhirServer();
  return useQuery<Organization[], FhirError>({
    queryKey: ["fhir", "treatment-list", "payers", serverUrl],
    queryFn: () =>
      searchAll<Organization>(
        `${serverUrl}/Organization?type=pay&_count=100`,
        "Organization",
      ),
    meta: { handledErrors: "all" },
  });
}

function listKey(serverUrl: string, id: string) {
  return ["fhir", "Group", id, serverUrl];
}

export function useList(id: string) {
  const { serverUrl } = useFhirServer();
  return useQuery<Group, FhirError>({
    queryKey: listKey(serverUrl, id),
    queryFn: () =>
      fhirFetch<Group>(`${serverUrl}/Group/${encodeURIComponent(id)}`, {
        headers: NO_CACHE,
      }),
    // Another window can change the list
    staleTime: 0,
    meta: { handledErrors: "all" },
  });
}

/** Reads the list again, and the list search, so that both show the new state. */
function useRefreshLists() {
  const { serverUrl } = useFhirServer();
  const queryClient = useQueryClient();
  return (id: string) =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: listKey(serverUrl, id) }),
      queryClient.invalidateQueries({
        queryKey: ["fhir", "search", serverUrl, "Group"],
      }),
    ]);
}

/**
 * Saves `next` in place of the list as it was read. The mutation stays pending
 * until the new state is read, so a second click cannot send an old version.
 */
export function useSaveList() {
  const { serverUrl } = useFhirServer();
  const refresh = useRefreshLists();
  return useMutation<unknown, FhirError, { read: Group; next: unknown }>({
    mutationKey: WRITE_KEY,
    meta: { handledErrors: "all" },
    mutationFn: ({ read, next }) => {
      const version = read.meta?.versionId;
      return fhirRequest(
        `${serverUrl}/Group/${encodeURIComponent(read.id ?? "")}`,
        {
          method: "PUT",
          headers: {
            ...WRITE_HEADERS,
            ...(version && { "If-Match": `W/"${version}"` }),
          },
          body: JSON.stringify(next),
        },
      );
    },
    onSettled: (_data, error, { read }) => {
      // A conflict means that the list on the page is old
      if (!error || error.status === 409 || error.status === 412) {
        return refresh(read.id ?? "");
      }
    },
  });
}

/** The id of the list of the payer that names the Patient, or null. */
export function useFindList() {
  const { serverUrl } = useFhirServer();
  return useMutation<
    string | null,
    FhirError,
    { payer: string; patient: string }
  >({
    meta: { handledErrors: "all" },
    mutationFn: async ({ payer, patient }) => {
      const params = new URLSearchParams({
        _profile: TREATMENT_RELATIONSHIP_PROFILE,
        "managing-entity": payer,
        _count: "100",
      });
      const lists = await searchAll<Group>(
        `${serverUrl}/Group?${params}`,
        "Group",
        { headers: NO_CACHE },
      );
      // A list can name the Patient with an absolute reference
      const wanted = referenceParts(patient);
      const found = lists.find((group) => {
        const member = referenceParts(listMember(group));
        return member?.type === wanted?.type && member?.id === wanted?.id;
      });
      return found?.id ?? null;
    },
  });
}

export interface NewList {
  payer: string;
  patient: string;
  provider: string;
}

function bodyId(text: string): string {
  if (!text) return "";
  const body = JSON.parse(text) as Group;
  return body.resourceType === "Group" ? (body.id ?? "") : "";
}

/** Creates a list and gives its id. */
export function useCreateList() {
  const { serverUrl } = useFhirServer();
  const refresh = useRefreshLists();
  return useMutation<string, FhirError, NewList>({
    mutationKey: WRITE_KEY,
    meta: { handledErrors: "all" },
    mutationFn: async ({ payer, patient, provider }) => {
      const answer = await fhirRequest(`${serverUrl}/Group`, {
        method: "POST",
        headers: WRITE_HEADERS,
        body: JSON.stringify(newList(payer, patient, provider, new Date())),
      });
      // The body can be empty, or not the Group, when a server ignores Prefer
      const located = answer.headers
        .get("Location")
        ?.match(/Group\/([^/]+)/)?.[1];
      return located ?? bodyId(answer.text);
    },
    onSuccess: (id) => refresh(id),
  });
}

/** The `Type/id` of a relative reference, with no version. */
function relativePath(reference: string | undefined): string | undefined {
  return reference && isRelativeReference(reference)
    ? reference.split("/_history/")[0]
    : undefined;
}

/** Reads a relative reference only, so list data cannot send the browser to another host. */
function referencedQuery<T extends FhirResource>(
  serverUrl: string,
  reference: string | undefined,
) {
  const path = relativePath(reference);
  return {
    queryKey: ["fhir", "treatment-list", "read", serverUrl, path ?? null],
    queryFn: () => fhirFetch<T>(`${serverUrl}/${path}`),
    enabled: !!path,
    staleTime: 5 * 60 * 1000,
    // The row shows the reference as it is
    meta: { handledErrors: "all" as const },
  };
}

function useReferenced<T extends FhirResource>(reference?: Reference) {
  const { serverUrl } = useFhirServer();
  return useQuery<T, FhirError>(
    referencedQuery<T>(serverUrl, reference?.reference),
  ).data;
}

/**
 * Tells if a picker row is in the list, or adds no NPI that the match does not
 * read from the list already.
 */
export function useListed(list: Group | undefined) {
  const { serverUrl } = useFhirServer();
  const listed = list ? listedProviders(list) : [];
  const read = (references: (string | undefined)[]) => ({
    // Equal keys in one call log a warning
    queries: [...new Set(references)].map((reference) =>
      referencedQuery<FhirResource>(serverUrl, reference),
    ),
  });
  const entries = useQueries(read(listed));
  const roles = entries.flatMap(({ data }) =>
    data?.resourceType === "PractitionerRole" ? [data] : [],
  );
  const linked = useQueries(
    read(roles.map((role) => relativePath(role.practitioner?.reference))),
  );
  const npis = new Set(
    [...entries, ...linked].flatMap(({ data }) =>
      data?.resourceType === "Practitioner" ? npisOf(data) : [],
    ),
  );
  const organizations = new Set(
    roles.map((role) => relativePath(role.organization?.reference)),
  );

  return {
    isLoading: [...entries, ...linked].some((query) => query.isLoading),
    isListed(
      row: Practitioner | PractitionerRole,
      included: FhirResource[],
    ): boolean {
      if (listed.includes(`${row.resourceType}/${row.id}`)) return true;
      const role = row.resourceType === "PractitionerRole" ? row : undefined;
      const path = relativePath(role?.practitioner?.reference);
      const clinician =
        row.resourceType === "Practitioner"
          ? row
          : included.find(
              (found): found is Practitioner =>
                found.resourceType === "Practitioner" &&
                `Practitioner/${found.id}` === path,
            );
      const added = clinician ? npisOf(clinician) : [];
      if (added.length === 0 || !added.every((npi) => npis.has(npi))) {
        return false;
      }
      const organization = relativePath(role?.organization?.reference);
      return !organization || organizations.has(organization);
    },
  };
}

/** The names and NPIs behind `member.entity` of a list. */
export function useProvider(entity: Reference | undefined) {
  const resource = useReferenced<FhirResource>(entity);
  const role =
    resource?.resourceType === "PractitionerRole" ? resource : undefined;
  const linked = useReferenced<Practitioner>(role?.practitioner);
  const organization = useReferenced<Organization>(role?.organization);
  const practitioner =
    linked ??
    (resource?.resourceType === "Practitioner" ? resource : undefined);
  // With no reference, the row shows the display in its place
  const display = entity?.reference ? entity.display : undefined;
  const shownNpi = (found: Practitioner | Organization | undefined) =>
    found ? npiText(found) : "";
  return {
    name:
      (practitioner && nameText(practitioner.name)) ??
      role?.practitioner?.display ??
      display,
    npi: shownNpi(practitioner),
    organization: role?.organization && {
      name:
        organization?.name ??
        role.organization.display ??
        role.organization.reference,
      npi: shownNpi(organization),
    },
  };
}
