import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listJobs, saveJob } from "@/lib/async-job";
import { loadDraft } from "@/lib/match-draft";
import { fieldsFromBlock } from "@/lib/provider-match";
import { Route } from "./index";

vi.mock("@/components/code-view", () => ({
  CodeView: ({
    value,
    language,
    label,
  }: {
    value: string;
    language: string;
    label: string;
  }) => (
    <section aria-label={label} data-language={language}>
      {value}
    </section>
  ),
}));

const router = vi.hoisted(() => {
  let search: Record<string, unknown> = {};
  const listeners = new Set<() => void>();
  const replaced: boolean[] = [];
  return {
    replaced,
    get: () => search,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next: Record<string, unknown>) => {
      search = next;
      for (const listener of listeners) listener();
    },
  };
});

vi.mock("@tanstack/react-router", async () => {
  const { useSyncExternalStore } = await import("react");
  const navigate = ({
    search,
    replace,
  }: {
    search: (previous: Record<string, unknown>) => Record<string, unknown>;
    replace?: boolean;
  }) => {
    router.replaced.push(replace === true);
    router.set(search(router.get()));
  };
  return {
    createFileRoute: () => (options: object) => ({
      options,
      useSearch: () => useSyncExternalStore(router.subscribe, router.get),
    }),
    useNavigate: () => navigate,
    Link: ({ children }: { children: React.ReactNode }) => (
      <a href="/">{children}</a>
    ),
  };
});

const server = `${window.location.origin}/fhir`;
const fetchMock = vi.fn();

function renderPage() {
  const MatchPage = Route.options.component as ComponentType;
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MatchPage />
    </QueryClientProvider>,
  );
}

function kickOffCall() {
  return fetchMock.mock.calls.find(
    (call) => (call[1] as RequestInit | undefined)?.method === "POST",
  );
}

function kickOffSucceeds() {
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
    init?.method === "POST"
      ? new Response(null, {
          status: 202,
          headers: { "Content-Location": `${server}/status/1` },
        })
      : new Response(null, {
          status: 202,
          headers: { "Retry-After": "120" },
        }),
  );
}

function goToSend() {
  fireEvent.click(
    screen.getByRole("button", { name: "Next: Review and send" }),
  );
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("match page", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("fhir-server-url", server);
    sessionStorage.clear();
    router.set({});
    router.replaced.length = 0;
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sets the NPI defaults for the own server", () => {
    renderPage();
    expect(screen.getByLabelText("Practitioner NPI")).toHaveValue("1999900032");
    expect(screen.getByLabelText("Organization NPI")).toHaveValue("1999900024");
  });

  it("leaves the NPIs empty for a target that is not the own server", () => {
    localStorage.setItem("fhir-server-url", "http://localhost:8080/fhir");
    renderPage();
    expect(screen.getByLabelText("Practitioner NPI")).toHaveValue("");
    expect(screen.getByLabelText("Organization NPI")).toHaveValue("");
  });

  it("shows the member that is selected in the list", () => {
    renderPage();
    fill("Family name", "Marquez");
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));
    expect(screen.getByLabelText("Family name")).toHaveValue("");
    expect(
      screen.getByRole("heading", { name: "MemberBundle 2" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /^Member 1: Marquez/ }));
    expect(screen.getByLabelText("Family name")).toHaveValue("Marquez");
  });

  it("drops the server search of a member when another member is selected", () => {
    renderPage();
    fill("Patient name or id", "Okafor");
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));
    expect(screen.getByLabelText("Patient name or id")).toHaveValue("");
  });

  it("copies the attestation of the last member to an added member", () => {
    renderPage();
    fill("Practitioner NPI", "1234567893");
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));
    expect(screen.getByLabelText("Practitioner NPI")).toHaveValue("1234567893");
  });

  it("adds a member and removes the selected member", () => {
    renderPage();
    expect(screen.queryByRole("button", { name: /^Remove member/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));
    expect(screen.getByRole("button", { name: "1 Members (2)" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Remove member 2" }));
    expect(screen.getByRole("button", { name: /Members \(1\)/ })).toBeVisible();
    expect(screen.getAllByLabelText("Member ID")).toHaveLength(1);
  });

  it("selects the next member after the first member is removed", () => {
    renderPage();
    fill("Family name", "Marquez");
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));
    fill("Family name", "Okafor");
    fireEvent.click(screen.getByRole("button", { name: /^Member 1: Marquez/ }));
    fireEvent.click(screen.getByRole("button", { name: "Remove member 1" }));
    expect(screen.getByLabelText("Family name")).toHaveValue("Okafor");
    expect(
      screen.getByRole("heading", { name: "MemberBundle 1" }),
    ).toBeVisible();
  });

  it("keeps a member that is added while a server fill reads the Organization", async () => {
    let finishRead: (response: Response) => void = () => {};
    fetchMock.mockImplementation(async (url: string) => {
      const { pathname } = new URL(url, window.location.origin);
      const bundle = (resource: object) =>
        new Response(
          JSON.stringify({
            resourceType: "Bundle",
            type: "searchset",
            entry: [{ resource }],
          }),
        );
      if (pathname.endsWith("/Patient")) {
        return bundle({
          resourceType: "Patient",
          id: "member-7",
          name: [{ family: "Okafor", given: ["Tomas"] }],
        });
      }
      if (pathname.endsWith("/Coverage")) {
        return bundle({
          resourceType: "Coverage",
          id: "cov-a",
          status: "active",
          subscriberId: "A-1",
          beneficiary: { reference: "Patient/member-7" },
          payor: [{ reference: "Organization/payer-1" }],
        });
      }
      return new Promise<Response>((resolve) => {
        finishRead = resolve;
      });
    });
    renderPage();
    fill("Patient name or id", "Okafor");
    fireEvent.click(screen.getByRole("button", { name: "Search by name" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Choose Patient/member-7" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Use Coverage/cov-a" }),
    );
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some((call) =>
          String(call[0]).includes("/Organization/"),
        ),
      ).toBe(true),
    );

    fireEvent.click(screen.getByRole("button", { name: "Add member" }));
    fill("Family name", "Added");
    finishRead(
      new Response(
        JSON.stringify({ resourceType: "Organization", id: "payer-1" }),
      ),
    );

    expect(
      await screen.findByRole("button", { name: /^Member 1: Okafor/ }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /^Member 2: Added/ }),
    ).toBeVisible();
    const draft = loadDraft(server) ?? [];
    expect(draft.map((block) => fieldsFromBlock(block).family)).toEqual([
      "Okafor",
      "Added",
    ]);
    expect(fieldsFromBlock(draft[0]).memberId).toBe("A-1");
  });

  it("shows the draft again after the page is mounted again", () => {
    const { unmount } = renderPage();
    fill("Member ID", "LHP-204817");
    unmount();
    renderPage();
    expect(screen.getByLabelText("Member ID")).toHaveValue("LHP-204817");
  });

  it("starts a new draft with Clear request", () => {
    renderPage();
    fill("Member ID", "LHP-204817");
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear request" }));
    expect(screen.getByRole("button", { name: /Members \(1\)/ })).toBeVisible();
    expect(screen.getByLabelText("Member ID")).toHaveValue("");
    expect(loadDraft(server)).toBeUndefined();
  });

  it("shows the request body and the members under Review and send", () => {
    renderPage();
    fill("Family name", "Marquez");
    goToSend();
    expect(router.get()).toEqual({ step: "send" });
    expect(
      screen.getByText("Request body: Parameters, 1 MemberBundle"),
    ).toBeVisible();
    const view = screen.getByLabelText("Request body");
    expect(view).toHaveAttribute("data-language", "json");
    expect(view.textContent).toMatch(/"name": "MemberBundle"/);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith(view.textContent);
    fireEvent.click(screen.getByRole("button", { name: "Back: Members" }));
    expect(router.get()).toMatchObject({ step: "members" });
  });

  it("shows a member id that equals the payor identifier value two times without a duplicate key warning", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    renderPage();
    fill("Member ID", "SAME-1");
    fill("Payor identifier value", "SAME-1");
    goToSend();
    expect(
      screen.getAllByText("SAME-1", { selector: "span span" }),
    ).toHaveLength(2);
    expect(
      consoleError.mock.calls.some((call) =>
        String(call[0]).includes("same key"),
      ),
    ).toBe(false);
    consoleError.mockRestore();
  });

  describe("results", () => {
    const manifest = {
      transactionTime: "2026-12-15T10:00:00Z",
      request: `${server}/x`,
      requiresAccessToken: false,
      output: [{ type: "Group", url: `${server}/Binary/g` }],
    };

    function saveTwoJobs() {
      for (const [id, kind, startedAt] of [
        ["a", "provider-member-match", "2026-12-15T10:00:00.000Z"],
        ["b", "davinci-data-export", "2026-12-15T11:00:00.000Z"],
      ] as const) {
        saveJob(server, {
          id,
          kind,
          statusUrl: `${server}/status/${id}`,
          requestUrl: `${server}/op`,
          startedAt,
        });
      }
      fetchMock.mockImplementation(async (url: string) =>
        url.includes("/status/")
          ? new Response(JSON.stringify(manifest))
          : new Response(""),
      );
    }

    it("selects the newest job when the URL has no job", async () => {
      router.set({ step: "results" });
      saveTwoJobs();
      renderPage();

      expect(await screen.findByText(`${server}/status/b`)).toBeInTheDocument();
      expect(screen.queryByText(`${server}/status/a`)).toBeNull();
      expect(
        screen.getAllByRole("button", { name: /^(running|complete),/ })[0],
      ).toHaveAttribute("aria-current", "true");
      expect(
        screen.getByRole("button", { name: /Results \(2\)/ }),
      ).toBeVisible();
    });

    it("selects the job of the URL and shows the match result only for a provider-member-match job", async () => {
      router.set({ step: "results", job: "a" });
      saveTwoJobs();
      renderPage();

      expect(await screen.findByText(`${server}/status/a`)).toBeInTheDocument();
      expect(await screen.findAllByText("No Group in this file")).toHaveLength(
        1,
      );
      fireEvent.click(screen.getAllByRole("button", { name: /^complete,/ })[0]);

      expect(router.get()).toEqual({ step: "results", job: "b" });
      expect(router.replaced).toEqual([true]);
      expect(await screen.findByText(`${server}/status/b`)).toBeInTheDocument();
      expect(screen.queryByText("No Group in this file")).toBeNull();
    });
  });

  it("selects the newest job that is left after the selected job is cancelled", async () => {
    router.set({ step: "results", job: "b" });
    for (const [id, startedAt] of [
      ["a", "2026-12-15T10:00:00.000Z"],
      ["b", "2026-12-15T11:00:00.000Z"],
    ]) {
      saveJob(server, {
        id,
        kind: "provider-member-match",
        statusUrl: `${server}/status/${id}`,
        requestUrl: `${server}/op`,
        startedAt,
      });
    }
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "DELETE"
        ? new Response(null, { status: 204 })
        : new Response(null, {
            status: 202,
            headers: { "Retry-After": "120" },
          }),
    );
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(await screen.findByText(`${server}/status/a`)).toBeInTheDocument();
    expect(screen.queryByText(`${server}/status/b`)).toBeNull();
    expect(listJobs(server).map((job) => job.id)).toEqual(["a"]);
    expect(router.get()).toEqual({ step: "results" });
    expect(router.replaced).toEqual([true]);
  });

  it("takes a cancelled job out of the list at once", async () => {
    kickOffSucceeds();
    renderPage();
    goToSend();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(await screen.findByText("No jobs in this tab")).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(
        (call) => (call[1] as RequestInit | undefined)?.method === "DELETE",
      ),
    ).toHaveLength(1);
  });

  it("sends the request async to Group/$provider-member-match and goes to the results", async () => {
    kickOffSucceeds();
    renderPage();
    fill("Family name", "Marquez");
    fill("Member ID", "LHP-204817");
    goToSend();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText(`${server}/status/1`)).toBeInTheDocument();
    const [url, init] = kickOffCall() ?? [];
    const headers = (init as RequestInit).headers as Headers;
    expect(url).toBe(`${server}/Group/$provider-member-match`);
    expect(headers.get("Prefer")).toBe("respond-async");
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.resourceType).toBe("Parameters");
    expect(body.parameter[0].part[1].resource.subscriberId).toBe("LHP-204817");
    const [job] = listJobs(server);
    expect(listJobs(server)).toHaveLength(1);
    expect(job.summary).toBe("1 member: Marquez");
    expect(router.get()).toEqual({ step: "results", job: job.id });
    expect(loadDraft(server)).toHaveLength(1);
  });

  it("shows the raw answer of a kick-off 200 with a body", async () => {
    fetchMock.mockResolvedValue(
      new Response('{"resourceType":"Parameters","parameter":[]}', {
        status: 200,
      }),
    );
    renderPage();
    goToSend();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Kick-off answer: 200")).toBeInTheDocument();
    const view = screen.getByLabelText("Kick-off answer body");
    expect(view.textContent).toBe(
      '{"resourceType":"Parameters","parameter":[]}',
    );
    expect(view).toHaveAttribute("data-language", "json");
    expect(listJobs(server)).toEqual([]);
    expect(router.get()).toEqual({ step: "send" });
  });

  it("shows the raw answer of a kick-off 400 with an HTML body", async () => {
    const html = "<html><body>Bad Request</body></html>";
    fetchMock.mockResolvedValue(
      new Response(html, {
        status: 400,
        headers: { "Content-Type": "text/html" },
      }),
    );
    renderPage();
    goToSend();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Kick-off answer: 400")).toBeInTheDocument();
    const view = screen.getByLabelText("Kick-off answer body");
    expect(view.textContent).toBe(html);
    expect(view).toHaveAttribute("data-language", "plaintext");
  });
});
