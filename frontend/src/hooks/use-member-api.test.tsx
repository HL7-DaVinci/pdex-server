import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { Bundle, Consent } from "fhir/r4";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildProviderConsent } from "@/lib/member-record";
import { usePatient } from "./use-clinical-api";
import {
  useConsents,
  useCreateConsent,
  useMemberCoverages,
  useOrganization,
  usePriorAuthorization,
  useReferenceName,
  useSavePayerToPayerConsent,
} from "./use-member-api";
import { usePagedSearch } from "./use-paged-search";

const fetchMock = vi.fn();

function json(body: object, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

function bundle(resources: object[], next?: string): Bundle {
  return {
    resourceType: "Bundle",
    type: "searchset",
    link: next ? [{ relation: "next", url: next }] : [],
    entry: resources.map((resource) => ({ resource })) as Bundle["entry"],
  };
}

function urlOf(call: unknown[]) {
  return new URL(String(call[0]), window.location.origin);
}

function wrapperWithClient() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
}

describe("member requests", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each<[string, () => unknown, "all" | undefined]>([
    ["usePatient", () => usePatient("1"), undefined],
    [
      "usePatient with a meta",
      () => usePatient("1", { handledErrors: "all" }),
      "all",
    ],
    ["usePriorAuthorization", () => usePriorAuthorization("1"), "all"],
    ["useConsents", () => useConsents("1"), "all"],
    ["useMemberCoverages", () => useMemberCoverages("1"), undefined],
    [
      "useMemberCoverages with a meta",
      () => useMemberCoverages("1", { handledErrors: "all" }),
      "all",
    ],
  ])("gives the meta of %s to the query", (_name, useHook, handledErrors) => {
    fetchMock.mockImplementation(async () => json(bundle([])));
    const { queryClient, wrapper } = wrapperWithClient();
    renderHook(useHook, { wrapper });
    expect(queryClient.getQueryCache().getAll()[0].meta?.handledErrors).toBe(
      handledErrors,
    );
  });

  describe("usePriorAuthorization", () => {
    it("encodes the id in the path", async () => {
      fetchMock.mockResolvedValue(
        json({ resourceType: "ExplanationOfBenefit", id: "a" }),
      );
      const { wrapper } = wrapperWithClient();

      const { result } = renderHook(() => usePriorAuthorization("a/b?c"), {
        wrapper,
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(String(fetchMock.mock.calls[0][0])).toMatch(
        /\/ExplanationOfBenefit\/a%2Fb%3Fc$/,
      );
    });
  });

  describe("useConsents", () => {
    it("asks for a fresh answer", async () => {
      fetchMock.mockResolvedValue(json(bundle([])));
      const { wrapper } = wrapperWithClient();

      const { result } = renderHook(() => useConsents("1"), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      const [, init] = fetchMock.mock.calls[0];
      expect(init.headers.get("Cache-Control")).toBe("no-cache");
      const url = urlOf(fetchMock.mock.calls[0]);
      expect(url.pathname).toMatch(/\/Consent$/);
      expect(url.searchParams.get("patient")).toBe("1");
      expect(url.searchParams.get("_count")).toBe("100");
      expect(url.searchParams.get("_sort")).toBe("-_lastUpdated");
    });

    it("reads each page", async () => {
      const nextUrl = "http://localhost/fhir?_getpages=x&_getpagesoffset=100";
      fetchMock
        .mockResolvedValueOnce(
          json(bundle([{ resourceType: "Consent", id: "a" }], nextUrl)),
        )
        .mockResolvedValueOnce(
          json(bundle([{ resourceType: "Consent", id: "b" }])),
        );
      const { wrapper } = wrapperWithClient();

      const { result } = renderHook(() => useConsents("1"), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data?.map((consent) => consent.id)).toEqual([
        "a",
        "b",
      ]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const [secondUrl, init] = fetchMock.mock.calls[1];
      expect(secondUrl).toBe(nextUrl);
      expect(init.headers.get("Cache-Control")).toBe("no-cache");
    });
  });

  describe("useMemberCoverages", () => {
    it("searches the Coverage of the patient", async () => {
      fetchMock.mockResolvedValue(json(bundle([])));
      const { wrapper } = wrapperWithClient();

      const { result } = renderHook(() => useMemberCoverages("1"), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      const url = urlOf(fetchMock.mock.calls[0]);
      expect(url.pathname).toMatch(/\/Coverage$/);
      expect(url.searchParams.get("patient")).toBe("1");
      expect(url.searchParams.get("_count")).toBe("100");
    });

    it("reads each page", async () => {
      const nextUrl = "http://localhost/fhir?_getpages=x&_getpagesoffset=100";
      fetchMock
        .mockResolvedValueOnce(
          json(bundle([{ resourceType: "Coverage", id: "a" }], nextUrl)),
        )
        .mockResolvedValueOnce(
          json(bundle([{ resourceType: "Coverage", id: "b" }])),
        );
      const { wrapper } = wrapperWithClient();

      const { result } = renderHook(() => useMemberCoverages("1"), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data?.map((coverage) => coverage.id)).toEqual([
        "a",
        "b",
      ]);
      expect(fetchMock.mock.calls[1][0]).toBe(nextUrl);
    });
  });

  describe("useReferenceName", () => {
    it.each([
      "#contained-1",
      "urn:uuid:1234",
      "http://other.example/fhir/Organization/1",
    ])("sends no read for the reference %s", (reference) => {
      const { wrapper } = wrapperWithClient();
      const { result } = renderHook(() => useReferenceName({ reference }), {
        wrapper,
      });
      expect(result.current).toBe(reference);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("shows the reference of a Practitioner with no name", async () => {
      fetchMock.mockResolvedValue(
        json({ resourceType: "Practitioner", id: "3" }),
      );
      const { wrapper, queryClient } = wrapperWithClient();

      const { result } = renderHook(
        () => useReferenceName({ reference: "Practitioner/3" }),
        { wrapper },
      );

      await waitFor(() =>
        expect(queryClient.getQueryCache().getAll()[0]?.state.status).toBe(
          "success",
        ),
      );
      expect(result.current).toBe("Practitioner/3");
    });

    it("reads the resource without the version part", async () => {
      fetchMock.mockResolvedValue(
        json({ resourceType: "Organization", id: "1", name: "Acme" }),
      );
      const { wrapper } = wrapperWithClient();

      const { result } = renderHook(
        () => useReferenceName({ reference: "Organization/1/_history/2" }),
        { wrapper },
      );

      await waitFor(() => expect(result.current).toBe("Acme"));
      expect(urlOf(fetchMock.mock.calls[0]).pathname).toMatch(
        /\/Organization\/1$/,
      );
    });

    it.each([
      [
        "the plan class name",
        {
          class: [
            {
              type: { coding: [{ code: "plan" }] },
              value: "P-9",
              name: "Gold Plan",
            },
          ],
        },
        "Gold Plan",
      ],
      [
        "the plan class value",
        { class: [{ type: { coding: [{ code: "plan" }] }, value: "P-9" }] },
        "P-9",
      ],
      [
        "the text of the type",
        { type: { text: "Health plan" } },
        "Health plan",
      ],
    ])("names a Coverage by %s", async (_, fields, expected) => {
      fetchMock.mockResolvedValue(
        json({ resourceType: "Coverage", id: "c1", ...fields }),
      );
      const { wrapper } = wrapperWithClient();

      const { result } = renderHook(
        () => useReferenceName({ reference: "Coverage/c1" }),
        { wrapper },
      );

      await waitFor(() => expect(result.current).toBe(expected));
    });

    it("names a Location by its name", async () => {
      fetchMock.mockResolvedValue(
        json({ resourceType: "Location", id: "l1", name: "Main Clinic" }),
      );
      const { wrapper } = wrapperWithClient();

      const { result } = renderHook(
        () => useReferenceName({ reference: "Location/l1" }),
        { wrapper },
      );

      await waitFor(() => expect(result.current).toBe("Main Clinic"));
    });

    it.each([
      [
        "the practitioner",
        {
          practitioner: { display: "Dr. Chen" },
          organization: { display: "Acme" },
        },
        "Dr. Chen",
      ],
      ["the organization", { organization: { display: "Acme" } }, "Acme"],
    ])("names a PractitionerRole by %s", async (_, fields, expected) => {
      fetchMock.mockResolvedValue(
        json({ resourceType: "PractitionerRole", id: "r1", ...fields }),
      );
      const { wrapper } = wrapperWithClient();

      const { result } = renderHook(
        () => useReferenceName({ reference: "PractitionerRole/r1" }),
        { wrapper },
      );

      await waitFor(() => expect(result.current).toBe(expected));
    });

    it("names a Medication by the text of its code", async () => {
      fetchMock.mockResolvedValue(
        json({
          resourceType: "Medication",
          id: "m1",
          code: { text: "Lisinopril 10 mg", coding: [{ code: "C1" }] },
        }),
      );
      const { wrapper } = wrapperWithClient();

      const { result } = renderHook(
        () => useReferenceName({ reference: "Medication/m1" }),
        { wrapper },
      );

      await waitFor(() => expect(result.current).toBe("Lisinopril 10 mg"));
      expect(urlOf(fetchMock.mock.calls[0]).pathname).toMatch(
        /\/Medication\/m1$/,
      );
    });

    it("gives the display with no request", () => {
      const { wrapper } = wrapperWithClient();
      const { result } = renderHook(
        () =>
          useReferenceName({ reference: "Organization/1", display: "Acme" }),
        { wrapper },
      );
      expect(result.current).toBe("Acme");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("reads the resource for the name, and shows the reference until then", async () => {
      fetchMock.mockResolvedValue(
        json({ resourceType: "Organization", id: "1", name: "Acme Health" }),
      );
      const { wrapper } = wrapperWithClient();

      const { result } = renderHook(
        () => useReferenceName({ reference: "Organization/1" }),
        { wrapper },
      );

      expect(result.current).toBe("Organization/1");
      await waitFor(() => expect(result.current).toBe("Acme Health"));
      expect(urlOf(fetchMock.mock.calls[0]).pathname).toMatch(
        /\/Organization\/1$/,
      );
    });

    it("gives the official name of a Practitioner as text", async () => {
      fetchMock.mockResolvedValue(
        json({
          resourceType: "Practitioner",
          id: "2",
          name: [
            { use: "nickname", text: "Annie" },
            { use: "official", given: ["Ann"], family: "Lee" },
          ],
        }),
      );
      const { wrapper } = wrapperWithClient();

      const { result } = renderHook(
        () => useReferenceName({ reference: "Practitioner/2" }),
        { wrapper },
      );

      await waitFor(() => expect(result.current).toBe("Ann Lee"));
    });

    it("keeps the reference text when the read fails", async () => {
      fetchMock.mockResolvedValue(
        json({ resourceType: "OperationOutcome", issue: [] }, 404),
      );
      const { wrapper } = wrapperWithClient();

      const { result } = renderHook(
        () => useReferenceName({ reference: "Organization/9" }),
        { wrapper },
      );

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(result.current).toBe("Organization/9");
    });

    it("sends one request for each distinct reference", async () => {
      fetchMock.mockResolvedValue(
        json({ resourceType: "Organization", id: "1", name: "A" }),
      );
      const { wrapper } = wrapperWithClient();

      const { result } = renderHook(
        () => [
          useReferenceName({ reference: "Organization/1" }),
          useReferenceName({ reference: "Organization/1" }),
        ],
        { wrapper },
      );

      await waitFor(() => expect(result.current).toEqual(["A", "A"]));
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("useCreateConsent", () => {
    const payer = { reference: "Organization/payer-1" };
    const earlier = {
      resourceType: "Consent",
      id: "old-1",
    } as Consent;

    function mockServer(afterPost: () => Promise<Response>) {
      let posted = false;
      fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
        if (init.method === "POST") {
          posted = true;
          const created = { ...JSON.parse(String(init.body)), id: "new-1" };
          return json(created, 201);
        }
        return posted ? afterPost() : json(bundle([earlier]));
      });
    }

    it("posts the record with the headers", async () => {
      mockServer(async () => json(bundle([earlier])));
      const { wrapper } = wrapperWithClient();
      const { result } = renderHook(() => useCreateConsent("1"), { wrapper });

      await act(async () => {
        await result.current.mutateAsync({ type: "deny", payer });
      });

      const post = fetchMock.mock.calls.find(
        ([, init]) => init?.method === "POST",
      );
      const [, init] = post as [string, RequestInit & { headers: Headers }];
      const sent = JSON.parse(String(init.body));
      expect(sent).toEqual(
        buildProviderConsent(
          "1",
          payer,
          "deny",
          new Date(sent.provision.period.start),
        ),
      );
      expect(init.headers.get("Content-Type")).toBe("application/fhir+json");
      expect(init.headers.get("Prefer")).toBe("return=representation");
    });

    it("puts the new record first before the list is read again, and reads it again", async () => {
      let release: (response: Response) => void = () => {};
      mockServer(
        () =>
          new Promise<Response>((resolve) => {
            release = resolve;
          }),
      );
      const { queryClient, wrapper } = wrapperWithClient();
      const { result } = renderHook(
        () => ({ consents: useConsents("1"), create: useCreateConsent("1") }),
        { wrapper },
      );
      await waitFor(() => expect(result.current.consents.isSuccess).toBe(true));
      const getsBefore = fetchMock.mock.calls.filter(
        ([, i]) => i?.method !== "POST",
      ).length;

      await act(async () => {
        await result.current.create.mutateAsync({ type: "deny", payer });
      });

      await waitFor(() =>
        expect(result.current.consents.data?.map((c) => c.id)).toEqual([
          "new-1",
          "old-1",
        ]),
      );
      await waitFor(() =>
        expect(
          fetchMock.mock.calls.filter(([, i]) => i?.method !== "POST").length,
        ).toBe(getsBefore + 1),
      );
      expect(
        queryClient
          .getQueryCache()
          .findAll({ queryKey: ["fhir", "member", "Consent"] })[0]?.state
          .isInvalidated,
      ).toBe(true);
      release(json(bundle([earlier])));
    });

    it("reads a mounted paged Consent search again after the write", async () => {
      mockServer(async () => json(bundle([earlier])));
      const { wrapper } = wrapperWithClient();
      const { result } = renderHook(
        () => ({
          table: usePagedSearch<Consent>("Consent", { patient: "1" }),
          create: useCreateConsent("1"),
        }),
        { wrapper },
      );
      await waitFor(() => expect(result.current.table.records).toHaveLength(1));
      const reads = () =>
        fetchMock.mock.calls.filter(([, i]) => i?.method !== "POST").length;
      const before = reads();

      await act(async () => {
        await result.current.create.mutateAsync({ type: "deny", payer });
      });

      await waitFor(() => expect(reads()).toBe(before + 1));
    });

    it("keeps the data of useConsents undefined when it had no data", async () => {
      let release: (response: Response) => void = () => {};
      fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
        if (init?.method === "POST")
          return json({ resourceType: "Consent", id: "new-1" }, 201);
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      });
      const { queryClient, wrapper } = wrapperWithClient();
      const { result } = renderHook(() => useCreateConsent("1"), { wrapper });
      const key = ["fhir", "member", "Consent"];
      await act(async () => {
        await result.current.mutateAsync({ type: "deny", payer });
      });

      const cached = queryClient.getQueriesData({ queryKey: key });
      expect(cached.every(([, data]) => data === undefined)).toBe(true);
      release(json(bundle([])));
    });
  });

  describe("useOrganization", () => {
    it("reads Organization/<id> for a relative reference, also with a display", async () => {
      fetchMock.mockResolvedValue(
        json({ resourceType: "Organization", id: "payer-b", name: "N" }),
      );
      const { wrapper } = wrapperWithClient();
      const { result } = renderHook(
        () =>
          useOrganization({
            reference: "Organization/payer-b",
            display: "Northgate",
          }),
        { wrapper },
      );
      await waitFor(() => expect(result.current.data?.id).toBe("payer-b"));
      expect(urlOf(fetchMock.mock.calls[0]).pathname).toMatch(
        /\/Organization\/payer-b$/,
      );
    });

    it("gives null with no request for other references", async () => {
      const { wrapper } = wrapperWithClient();
      for (const reference of [
        "https://evil.example/Organization/x",
        "Patient/p1",
        "Organization/a/b",
      ]) {
        const { result } = renderHook(() => useOrganization({ reference }), {
          wrapper,
        });
        await waitFor(() => expect(result.current.data).toBeNull());
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("sends no request and has no data without a reference", () => {
      const { wrapper } = wrapperWithClient();
      const { result } = renderHook(() => useOrganization(undefined), {
        wrapper,
      });
      expect(result.current.data).toBeUndefined();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("useSavePayerToPayerConsent", () => {
    function saved() {
      return fetchMock.mock.calls.find(
        ([, init]) => init?.method === "POST" || init?.method === "PUT",
      ) as [string, RequestInit & { headers: Headers }];
    }

    it("posts a record with no id, with the headers", async () => {
      fetchMock.mockImplementation(async (_url: string, init: RequestInit) =>
        init?.method === "POST"
          ? json({ ...JSON.parse(String(init.body)), id: "new-1" }, 201)
          : json(bundle([])),
      );
      const { wrapper } = wrapperWithClient();
      const { result } = renderHook(() => useSavePayerToPayerConsent("1"), {
        wrapper,
      });
      const record = { resourceType: "Consent" } as Consent;
      await act(async () => {
        await result.current.mutateAsync(record);
      });
      const [url, init] = saved();
      expect(init.method).toBe("POST");
      expect(urlOf([url]).pathname).toMatch(/\/Consent$/);
      expect(JSON.parse(String(init.body))).toEqual(record);
      expect(init.headers.get("Content-Type")).toBe("application/fhir+json");
      expect(init.headers.get("Prefer")).toBe("return=representation");
    });

    it("puts a record with an id to Consent/<id>", async () => {
      fetchMock.mockImplementation(async (_url: string, init: RequestInit) =>
        init?.method === "PUT"
          ? json(JSON.parse(String(init.body)))
          : json(bundle([])),
      );
      const { wrapper } = wrapperWithClient();
      const { result } = renderHook(() => useSavePayerToPayerConsent("1"), {
        wrapper,
      });
      await act(async () => {
        await result.current.mutateAsync({
          resourceType: "Consent",
          id: "c 1",
        } as Consent);
      });
      const [url, init] = saved();
      expect(init.method).toBe("PUT");
      expect(urlOf([url]).pathname).toMatch(/\/Consent\/c%201$/);
    });

    it("reads the list of useConsents again after a save", async () => {
      fetchMock.mockImplementation(async (_url: string, init: RequestInit) =>
        init?.method === "POST"
          ? json({ resourceType: "Consent" }, 201)
          : json(bundle([])),
      );
      const { wrapper } = wrapperWithClient();
      const { result } = renderHook(
        () => ({
          consents: useConsents("1"),
          save: useSavePayerToPayerConsent("1"),
        }),
        { wrapper },
      );
      await waitFor(() => expect(result.current.consents.isSuccess).toBe(true));
      const reads = () =>
        fetchMock.mock.calls.filter(([, i]) => i?.method !== "POST").length;
      const before = reads();
      await act(async () => {
        await result.current.save.mutateAsync({
          resourceType: "Consent",
        } as Consent);
      });
      expect(reads()).toBe(before + 1);
    });

    it("reads a mounted paged Consent search again after a save", async () => {
      fetchMock.mockImplementation(async (_url: string, init: RequestInit) =>
        init?.method === "POST"
          ? json({ resourceType: "Consent" }, 201)
          : json(bundle([])),
      );
      const { wrapper } = wrapperWithClient();
      const { result } = renderHook(
        () => ({
          table: usePagedSearch<Consent>("Consent", { patient: "1" }),
          save: useSavePayerToPayerConsent("1"),
        }),
        { wrapper },
      );
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(result.current.table.isLoading).toBe(false));
      const reads = () =>
        fetchMock.mock.calls.filter(([, i]) => i?.method !== "POST").length;
      const before = reads();
      await act(async () => {
        await result.current.save.mutateAsync({
          resourceType: "Consent",
        } as Consent);
      });
      await waitFor(() => expect(reads()).toBe(before + 1));
    });
  });
});
