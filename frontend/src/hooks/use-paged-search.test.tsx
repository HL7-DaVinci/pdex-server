import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { Bundle, Encounter } from "fhir/r4";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePagedSearch } from "./use-paged-search";

const fetchMock = vi.fn();

function page(
  resources: object[],
  links: Record<string, string> = {},
  total?: number,
) {
  const body: Bundle = {
    resourceType: "Bundle",
    type: "searchset",
    total,
    link: Object.entries(links).map(([relation, url]) => ({ relation, url })),
    entry: resources.map((resource) => ({ resource })) as Bundle["entry"],
  };
  return new Response(JSON.stringify(body));
}

const encounter = (id: string) => ({
  resourceType: "Encounter",
  id,
  status: "finished",
  class: { code: "AMB" },
});

const provenance = {
  resourceType: "Provenance",
  id: "p1",
  target: [{ reference: "Encounter/e1" }],
  recorded: "2020-01-01T00:00:00Z",
  agent: [],
};

function renderPaged(
  initial: Record<string, string>,
  options?: { headers?: HeadersInit },
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return renderHook(
    ({ params }: { params: Record<string, string> }) =>
      usePagedSearch<Encounter>("Encounter", params, options),
    { wrapper, initialProps: { params: initial } },
  );
}

function lastUrl() {
  return String(fetchMock.mock.calls.at(-1)?.[0]);
}

describe("usePagedSearch", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends the request headers of the options with the first page and a later page", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        page([encounter("e1")], { next: "http://localhost/fhir?page=2" }),
      ),
    );
    const { result } = renderPaged(
      { patient: "1" },
      { headers: { "Cache-Control": "no-cache" } },
    );
    await waitFor(() => expect(result.current.records).toHaveLength(1));
    const headerOf = (call: unknown[]) =>
      (call[1] as { headers: Headers }).headers.get("Cache-Control");
    expect(headerOf(fetchMock.mock.calls[0])).toBe("no-cache");

    act(() =>
      result.current.pagination.onPageChange("http://localhost/fhir?page=2"),
    );
    await waitFor(() => expect(lastUrl()).toBe("http://localhost/fhir?page=2"));
    expect(headerOf(fetchMock.mock.calls.at(-1) as unknown[])).toBe("no-cache");
  });

  it("sends no Cache-Control header with no option", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(page([encounter("e1")])),
    );
    const { result } = renderPaged({ patient: "1" });
    await waitFor(() => expect(result.current.records).toHaveLength(1));
    const init = fetchMock.mock.calls[0][1] as { headers: Headers };
    expect(init.headers.get("Cache-Control")).toBeNull();
  });

  it("searches with the params and the page size, and gives the total", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(page([encounter("e1")], {}, 1)),
    );
    const { result } = renderPaged({ patient: "1" });
    await waitFor(() => expect(result.current.records).toHaveLength(1));
    const url = new URL(lastUrl(), window.location.origin);
    expect(url.pathname.endsWith("/Encounter")).toBe(true);
    expect(url.searchParams.get("patient")).toBe("1");
    expect(url.searchParams.get("_count")).toBe("50");
    expect(result.current.total).toBe(1);
    expect(result.current.pagination.total).toBe(1);
  });

  it("counts only the searched type in shown, and gives the other entries as included", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(page([encounter("e1"), provenance, encounter("e2")])),
    );
    const { result } = renderPaged({ patient: "1" });
    await waitFor(() => expect(result.current.records).toHaveLength(2));
    expect(result.current.pagination.shown).toBe(2);
    expect(result.current.included).toEqual([provenance]);
  });

  it("enables Previous and disables Next on a page with only a previous link", async () => {
    fetchMock
      .mockImplementationOnce(() =>
        Promise.resolve(page([encounter("e1")], { next: "http://x/p2" })),
      )
      .mockImplementationOnce(() =>
        Promise.resolve(page([encounter("e2")], { previous: "http://x/p1" })),
      );
    const { result } = renderPaged({ patient: "1" });
    await waitFor(() =>
      expect(result.current.pagination.next).toBe("http://x/p2"),
    );
    act(() => result.current.pagination.onPageChange("http://x/p2"));
    await waitFor(() =>
      expect(result.current.pagination.previous).toBe("http://x/p1"),
    );
    expect(lastUrl()).toBe("http://x/p2");
    expect(result.current.pagination.next).toBeUndefined();
  });

  it("starts at page 1 when a param changes while on page 2", async () => {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url === "http://x/p2"
          ? page([encounter("e2")], { previous: "http://x/p1" })
          : page([encounter("e1")], { next: "http://x/p2" }),
      ),
    );
    const { result, rerender } = renderPaged({ name: "a" });
    await waitFor(() => expect(result.current.pagination.next).toBeDefined());
    act(() => result.current.pagination.onPageChange("http://x/p2"));
    await waitFor(() => expect(result.current.records[0]?.id).toBe("e2"));

    rerender({ params: { name: "b" } });
    await waitFor(() => expect(result.current.records[0]?.id).toBe("e1"));
    expect(
      new URL(lastUrl(), window.location.origin).searchParams.get("name"),
    ).toBe("b");
  });

  it("starts at page 1 when the page size changes", async () => {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url === "http://x/p2"
          ? page([encounter("e2")])
          : page([encounter("e1")], { next: "http://x/p2" }),
      ),
    );
    const { result } = renderPaged({ patient: "1" });
    await waitFor(() => expect(result.current.pagination.next).toBeDefined());
    act(() => result.current.pagination.onPageChange("http://x/p2"));
    await waitFor(() => expect(result.current.records[0]?.id).toBe("e2"));

    act(() => result.current.pagination.onPageSizeChange(20));
    await waitFor(() => expect(result.current.records[0]?.id).toBe("e1"));
    expect(
      new URL(lastUrl(), window.location.origin).searchParams.get("_count"),
    ).toBe("20");
  });

  it("gives the error of a failed search", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response("{}", { status: 403 })),
    );
    const { result } = renderPaged({ patient: "1" });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.status).toBe(403);
  });

  it("keeps a separate page state for each use of the hook", async () => {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url === "http://x/p2"
          ? page([encounter("e2")])
          : page([encounter("e1")], { next: "http://x/p2" }),
      ),
    );
    const first = renderPaged({ patient: "1" });
    const second = renderPaged({ patient: "1" });
    await waitFor(() =>
      expect(first.result.current.pagination.next).toBeDefined(),
    );
    await waitFor(() =>
      expect(second.result.current.pagination.next).toBeDefined(),
    );
    act(() => first.result.current.pagination.onPageChange("http://x/p2"));
    await waitFor(() => expect(first.result.current.records[0]?.id).toBe("e2"));
    expect(second.result.current.records[0]?.id).toBe("e1");
  });
});

describe("usePagedSearch meta", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => page([]));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("gives the meta of the options to the query", async () => {
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () =>
        usePagedSearch<Encounter>(
          "Encounter",
          { patient: "1" },
          { meta: { handledErrors: [403] } },
        ),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(queryClient.getQueryCache().getAll()[0].meta).toEqual({
      handledErrors: [403],
    });
  });
});
