import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listJobs, saveJob } from "@/lib/async-job";
import { Route } from "./$groupId";

vi.mock("@/components/code-view", () => ({
  CodeView: ({ value, label }: { value: string; label: string }) => (
    <section aria-label={label}>{value}</section>
  ),
}));

const params = vi.hoisted(() => ({ groupId: "" }));
const router = vi.hoisted(() => {
  let search: Record<string, unknown> = {};
  const listeners = new Set<() => void>();
  return {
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
  return {
    createFileRoute: () => (options: object) => ({
      options,
      useSearch: () => useSyncExternalStore(router.subscribe, router.get),
    }),
    useParams: () => params,
    useNavigate:
      () =>
      (options: {
        search: (previous: Record<string, unknown>) => Record<string, unknown>;
      }) =>
        router.set(options.search(router.get())),
  };
});

vi.hoisted(() => {
  window.APP_CONFIG = { proxy: { passthrough: false }, login: {} };
});

const matched = JSON.parse(
  readFileSync(
    resolve(
      import.meta.dirname,
      "../../../../../server/src/main/resources/ig-examples/Group-example-provider-matched-group.json",
    ),
    "utf8",
  ),
);

function renderPage(groupId: string) {
  params.groupId = groupId;
  const GroupPage = Route.options.component as ComponentType;
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <GroupPage />
    </QueryClientProvider>,
  );
}

const server = `${window.location.origin}/fhir`;
const exportUrl = `${server}/Group/${matched.id}/$davinci-data-export`;

describe("Group page", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("fhir-server-url", server);
    sessionStorage.clear();
    router.set({});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? new Response(null, {
              status: 202,
              headers: { "Content-Location": `${server}/status/new` },
            })
          : url.includes("/status/")
            ? new Response(null, {
                status: 202,
                headers: { "Retry-After": "120" },
              })
            : url.endsWith(`/Group/${matched.id}`)
              ? new Response(JSON.stringify(matched))
              : new Response(
                  JSON.stringify({
                    resourceType: "OperationOutcome",
                    issue: [
                      {
                        severity: "error",
                        code: "not-found",
                        diagnostics: "Resource Group/missing is not known",
                      },
                    ],
                  }),
                  { status: 404 },
                ),
      ),
    );
  });

  it("shows the members of the IG example matched Group", async () => {
    renderPage(matched.id);

    const entity = await screen.findByText("Patient/payer-member-001");
    const row = entity.closest("tr") as HTMLElement;
    expect(within(row).getByText("false")).toBeInTheDocument();
    expect(
      within(row).getByText("base-ext-match-parameters: #prov-patient-1"),
    ).toBeInTheDocument();
  });

  it("shows the id, code, identifiers, managing entity and characteristics", async () => {
    renderPage(matched.id);

    expect(
      await screen.findByRole("heading", { name: `Group/${matched.id}` }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "http://example.org/payer/match-groups|MTG-2024-12-16-001",
      ),
    ).toBeInTheDocument();
    // The identifier of the Group and the value of its characteristic
    expect(
      screen.getAllByText("http://hl7.org/fhir/sid/us-npi|1982947230"),
    ).toHaveLength(2);
    expect(screen.getByText("Organization/Payer1")).toBeInTheDocument();
    expect(
      screen.getAllByText(
        "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/PdexMultiMemberMatchResultCS|match",
      ),
    ).toHaveLength(2);
    expect(
      screen.getByRole("button", { name: `View JSON of Group/${matched.id}` }),
    ).toBeInTheDocument();
  });

  it("shows the error of a 404", async () => {
    renderPage("missing");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Resource Group/missing is not known",
    );
  });

  it("encodes the Group id in the request path", async () => {
    renderPage("a/b c");

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    const urls = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
    expect(urls.find((url) => url.includes("/Group/"))).toMatch(
      /\/Group\/a%2Fb%20c$/,
    );
  });
  it("shows the step of the URL and changes it with the step bar", async () => {
    renderPage(matched.id);
    expect(
      await screen.findByRole("heading", { name: "Characteristics" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "3 Results (0)" })).toBeVisible();
    expect(screen.queryByText(`POST ${exportUrl}`)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "2 Export" }));
    expect(router.get()).toEqual({ step: "export" });
    expect(await screen.findByText(`POST ${exportUrl}`)).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Characteristics" }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^3 Results/ }));
    expect(
      await screen.findByText("No jobs of this requester in this tab"),
    ).toBeVisible();
  });

  it("lists the Patient members of the Group on the Export step", async () => {
    router.set({ step: "export" });
    renderPage(matched.id);
    const patients = matched.member
      .map(
        (member: { entity: { reference: string } }) => member.entity.reference,
      )
      .filter((reference: string) => reference.startsWith("Patient/"));
    expect(patients.length).toBeGreaterThan(0);
    for (const reference of patients) {
      expect(
        await screen.findByRole("checkbox", { name: `Select ${reference}` }),
      ).toBeVisible();
    }
  });

  it("sends the export as POST with Prefer and goes to the results", async () => {
    router.set({ step: "export" });
    renderPage(matched.id);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Condition" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText(`${server}/status/new`)).toBeVisible();
    const call = vi
      .mocked(fetch)
      .mock.calls.find(
        (c) => (c[1] as RequestInit | undefined)?.method === "POST",
      );
    const init = call?.[1] as RequestInit;
    expect(call?.[0]).toBe(exportUrl);
    expect((init.headers as Headers).get("Prefer")).toBe("respond-async");
    expect(JSON.parse(init.body as string)).toEqual({
      resourceType: "Parameters",
      parameter: [
        {
          name: "exportType",
          valueCanonical: "hl7.fhir.us.davinci-pdex#provider-snapshot",
        },
        { name: "_type", valueString: "Condition" },
      ],
    });
    const [job] = listJobs(server, "");
    expect(job).toMatchObject({
      kind: "davinci-data-export",
      requestUrl: exportUrl,
      summary: "provider-snapshot, Condition",
    });
    expect(router.get()).toEqual({ step: "results", job: job.id });
  });

  it("shows a kick-off error on the Export step", async () => {
    router.set({ step: "export" });
    renderPage(matched.id);
    vi.mocked(fetch).mockImplementation(async (url) =>
      String(url).endsWith("$davinci-data-export")
        ? new Response("<html>Bad Request</html>", { status: 400 })
        : new Response(JSON.stringify(matched)),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Send" }));
    expect(await screen.findByText("Kick-off answer: 400")).toBeVisible();
    expect(listJobs(server, "")).toEqual([]);
    expect(router.get()).toEqual({ step: "export" });
  });

  describe("results", () => {
    function saveJobs() {
      for (const [id, kind, requestUrl, startedAt] of [
        ["mine", "davinci-data-export", exportUrl, "2026-12-15T10:00:00.000Z"],
        [
          "other",
          "davinci-data-export",
          `${server}/Group/other/$davinci-data-export`,
          "2026-12-15T11:00:00.000Z",
        ],
        [
          "match",
          "provider-member-match",
          `${server}/Group/$provider-member-match`,
          "2026-12-15T12:00:00.000Z",
        ],
      ] as const) {
        saveJob(server, "", {
          id,
          kind,
          statusUrl: `${server}/status/${id}`,
          requestUrl,
          startedAt,
          summary: id,
        });
      }
    }

    it("shows only the export jobs of this Group", async () => {
      router.set({ step: "results" });
      saveJobs();
      renderPage(matched.id);

      expect(
        await screen.findByRole("button", { name: "3 Results (1)" }),
      ).toBeVisible();
      expect(await screen.findByText(`${server}/status/mine`)).toBeVisible();
      expect(screen.queryByText("other")).toBeNull();
      expect(screen.queryByText("match")).toBeNull();
    });

    it("selects the first job of this Group for an unknown job id or the job id of another Group", async () => {
      saveJobs();
      for (const job of ["nope", "other"]) {
        router.set({ step: "results", job });
        const { unmount } = renderPage(matched.id);
        expect(await screen.findByText(`${server}/status/mine`)).toBeVisible();
        expect(screen.queryByText(`${server}/status/other`)).toBeNull();
        unmount();
      }
    });

    it("removes the selected job and leaves the job out of the URL", async () => {
      router.set({ step: "results", job: "mine" });
      saveJobs();
      renderPage(matched.id);
      fireEvent.click(await screen.findByRole("button", { name: "Remove" }));

      expect(
        await screen.findByText("No jobs of this requester in this tab"),
      ).toBeVisible();
      expect(
        listJobs(server, "")
          .map((job) => job.id)
          .sort(),
      ).toEqual(["match", "other"]);
      expect(router.get()).toEqual({ step: "results" });
    });
  });

  it("waits for the requester before it lists the jobs, and keeps the job of the URL", async () => {
    for (const [id, startedAt] of [
      ["older", "2026-12-15T10:00:00.000Z"],
      ["newer", "2026-12-15T11:00:00.000Z"],
    ]) {
      saveJob(server, "org-a", {
        id,
        kind: "davinci-data-export",
        statusUrl: `${server}/status/${id}`,
        requestUrl: exportUrl,
        startedAt,
      });
    }
    const otherFetch = vi.mocked(fetch).getMockImplementation();
    let answerStatus = (_response: Response) => {};
    vi.mocked(fetch).mockImplementation(async (url, init) =>
      String(url).startsWith("/auth/status")
        ? new Promise<Response>((done) => {
            answerStatus = done;
          })
        : (otherFetch as typeof fetch)(url, init),
    );
    router.set({ step: "results", job: "older" });
    renderPage(matched.id);
    expect(screen.getByText("Loading...")).toBeVisible();

    answerStatus(
      new Response(
        JSON.stringify({
          signedIn: true,
          hl7B2b: { organization_id: "org-a" },
        }),
      ),
    );

    expect(await screen.findByText(`${server}/status/older`)).toBeVisible();
    expect(router.get()).toEqual({ step: "results", job: "older" });
  });

  it("does not wait for the people list", async () => {
    const config = window.APP_CONFIG;
    window.APP_CONFIG = { ...config, login: { people: true } };
    const otherFetch = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation(async (url, init) =>
      String(url).startsWith("/auth/status")
        ? new Response(JSON.stringify({ signedIn: false }))
        : String(url) === "/auth/people"
          ? new Promise<Response>(() => {})
          : (otherFetch as typeof fetch)(url, init),
    );
    renderPage(matched.id);

    expect(
      await screen.findByRole("heading", { name: `Group/${matched.id}` }),
    ).toBeVisible();
    window.APP_CONFIG = config;
  });

  it("keeps a step and a job of the URL and drops other values", () => {
    const validate = Route.options.validateSearch as (
      search: Record<string, unknown>,
    ) => Record<string, unknown>;
    expect(validate({ step: "export", job: "a" })).toEqual({
      step: "export",
      job: "a",
    });
    expect(validate({ step: "x", job: 3 })).toEqual({});
    expect(validate({})).toEqual({});
  });

  it("shows a Group read error alone, with no step bar", async () => {
    renderPage("missing");
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Steps" })).toBeNull();
  });
});
