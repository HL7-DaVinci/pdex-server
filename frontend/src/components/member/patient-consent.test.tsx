import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { Consent, Reference } from "fhir/r4";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatInstant } from "@/lib/clinical-formatters";
import { PatientConsent } from "./patient-consent";

vi.mock("@/components/json-viewer-dialog", () => ({
  JsonViewerDialog: ({
    data,
  }: {
    data: { resourceType: string; id?: string };
  }) => <p>{`viewer ${data.resourceType}/${data.id}`}</p>,
}));

const fetchMock =
  vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

const PURPOSE =
  "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/pdex-consent-api-purpose";
const payer = { reference: "Organization/payer-1" };
const payerB = { reference: "Organization/payer-2" };

function consent(
  id: string,
  type: "deny" | "permit",
  start: string,
  purpose = "provider-access",
): Consent {
  return {
    resourceType: "Consent",
    id,
    status: "active",
    scope: { coding: [{ code: "patient-privacy" }] },
    category: [{ coding: [{ system: PURPOSE, code: purpose }] }],
    ...(purpose === "provider-access" && { organization: [payer] }),
    provision: { type, period: { start } },
  } as Consent;
}

function bundle(resources: object[], next?: string, total?: number) {
  return new Response(
    JSON.stringify({
      resourceType: "Bundle",
      type: "searchset",
      total,
      link: next ? [{ relation: "next", url: next }] : [],
      entry: resources.map((resource) => ({ resource })),
    }),
  );
}

function searchParamsOf(url: string) {
  return new URL(url, "http://localhost").searchParams;
}

// The complete read has no category param. The table search has one.
function consentResponse(url: string, consents: Consent[]) {
  const category = searchParamsOf(url).get("category");
  if (!category) return bundle(consents);
  const code = category.split("|")[1];
  const found = consents.filter((entry) =>
    entry.category?.some((item) =>
      item.coding?.some((coding) => coding.code === code),
    ),
  );
  return bundle(found, undefined, found.length);
}

function tableSearches(code: string) {
  return fetchMock.mock.calls.filter(([url]) =>
    searchParamsOf(url).get("category")?.endsWith(`|${code}`),
  );
}

function posts() {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");
}

let releasePost: () => void = () => {};

function serve(
  initial: Consent[],
  {
    postStatus = 201,
    hold = false,
  }: {
    postStatus?: number;
    hold?: boolean;
  } = {},
) {
  let consents = initial;
  fetchMock.mockImplementation((url, init) => {
    if (init?.method === "POST") {
      if (postStatus !== 201) {
        return Promise.resolve(new Response("{}", { status: postStatus }));
      }
      const created = { ...JSON.parse(init.body as string), id: "new" };
      const respond = () => {
        consents = [created, ...consents];
        return new Response(JSON.stringify(created), { status: 201 });
      };
      if (hold) {
        return new Promise((resolve) => {
          releasePost = () => resolve(respond());
        });
      }
      return Promise.resolve(respond());
    }
    if (url.includes("/Organization/")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({ resourceType: "Organization", id: "payer-1" }),
        ),
      );
    }
    if (url.includes("/Coverage")) {
      return Promise.resolve(bundle([]));
    }
    return Promise.resolve(consentResponse(url, consents));
  });
}

function renderPage(plan: Reference | null = payer) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <PatientConsent memberId="1" plan={plan} />
    </QueryClientProvider>,
  );
}

function region(name: string) {
  return screen.getByRole("region", { name });
}

const PROVIDER = "Provider access (opt-out)";
const PAYER_TO_PAYER = "Payer-to-payer exchange (opt-in)";
const OTHER = "Other records (Consent)";

async function settled() {
  await screen.findByText("No Coverage on record.");
}

async function consentTable() {
  await settled();
  return await within(region(PROVIDER)).findByRole("table");
}

function p2p(id: string, status: Consent["status"] = "active"): Consent {
  return {
    ...consent(id, "permit", "2026-10-01T10:00:00Z", "payer-to-payer"),
    status,
  };
}

describe("PatientConsent", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the heading and the text of the page", async () => {
    serve([]);
    renderPage();
    expect(
      screen.getByRole("heading", { level: 2, name: "Consent" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 3,
        name: "Provider access (opt-out)",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Sharing of data with in-network providers who treat the patient is on unless the patient opts out.",
      ),
    ).toBeInTheDocument();
    await screen.findByRole("button", { name: "Stop sharing" });
  });

  it("shows the provider access section and the payer-to-payer section as level 3 headings", async () => {
    serve([consent("c1", "deny", "2026-10-01T10:00:00Z")]);
    renderPage();
    await consentTable();
    expect(
      screen
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual([
      "Provider access (opt-out)",
      "Payer-to-payer exchange (opt-in)",
    ]);
  });

  it("shows no status line and no button while data loads", () => {
    fetchMock.mockImplementation(() => new Promise(() => {}));
    renderPage();
    expect(
      screen.queryByText(/Sharing with providers is currently/),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /(Start|Stop) sharing/ }),
    ).toBeNull();
  });

  it("shows that sharing is on, with no record", async () => {
    serve([]);
    renderPage();
    expect(
      await screen.findByText("Sharing with providers is currently on"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop sharing" })).toBeEnabled();
  });

  it("shows that sharing is off, with the date, after a deny record", async () => {
    serve([consent("c1", "deny", "2026-11-05T10:00:00Z")]);
    renderPage();
    const status = await screen.findByText(
      /Sharing with providers is currently off/,
    );
    expect(status).toHaveTextContent("11/05/2026");
    expect(
      screen.getByRole("button", { name: "Start sharing again" }),
    ).toBeInTheDocument();
  });

  it("shows the error text and no button when the list fails", async () => {
    fetchMock.mockImplementation((url) =>
      Promise.resolve(
        url.includes("/Consent") && !searchParamsOf(url).get("category")
          ? new Response("{}", { status: 500, statusText: "Server Error" })
          : bundle([]),
      ),
    );
    renderPage();
    expect(
      await screen.findByText(/FHIR request failed: 500/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("sends nothing before the confirm, and nothing on cancel", async () => {
    serve([]);
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Stop sharing" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(posts()).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(posts()).toHaveLength(0);
  });

  it("sends one deny record on confirm, and then shows that sharing is off", async () => {
    serve([]);
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Stop sharing" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Stop sharing" }),
    );
    expect(
      await screen.findByText(/Sharing with providers is currently off/),
    ).toBeInTheDocument();
    expect(posts()).toHaveLength(1);
    const [url, init] = posts()[0];
    expect(url).toMatch(/\/Consent$/);
    expect(JSON.parse(init?.body as string).provision.type).toBe("deny");
  });

  it("sends one permit record to start sharing again", async () => {
    serve([consent("c1", "deny", "2026-11-05T10:00:00Z")]);
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Start sharing again" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Start sharing again" }),
    );
    await screen.findByText(/Sharing with providers is currently on/);
    expect(posts()).toHaveLength(1);
    expect(JSON.parse(posts()[0][1]?.body as string).provision.type).toBe(
      "permit",
    );
  });

  it("sends one write only, however the user tries to close the dialog or click again", async () => {
    serve([], { hold: true });
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Stop sharing" }),
    );
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", {
      name: "Stop sharing",
    });
    fireEvent.click(confirm);
    await waitFor(() => expect(confirm).toBeDisabled());
    fireEvent.click(confirm);

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    const [pageButton] = screen
      .getAllByRole("button", { name: "Stop sharing", hidden: true })
      .filter((button) => !dialog.contains(button));
    expect(pageButton).toBeDisabled();
    fireEvent.click(pageButton);
    expect(posts()).toHaveLength(1);

    releasePost();
    expect(
      await screen.findByText(/Sharing with providers is currently off/),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(posts()).toHaveLength(1);
  });

  it("keeps the choice of the moment the dialog opened", async () => {
    serve([]);
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Stop sharing" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Stop sharing?")).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });

  it("shows the error of a failed write and keeps the status", async () => {
    serve([], { postStatus: 403 });
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Stop sharing" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Stop sharing" }),
    );
    expect(
      await screen.findByText(/FHIR request failed: 403/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Sharing with providers is currently on"),
    ).toBeInTheDocument();
  });

  it("shows no state line, turns the button off and posts nothing when there is no plan", async () => {
    serve([consent("c1", "permit", "2026-10-01T10:00:00Z")]);
    renderPage(null);
    const provider = within(region(PROVIDER));
    expect(
      await provider.findByText("No health plan found for this member"),
    ).toBeInTheDocument();
    expect(
      provider.queryByText(/Sharing with providers is currently/),
    ).toBeNull();
    expect(
      provider.getByRole("button", { name: "Stop sharing" }),
    ).toBeDisabled();
    await consentTable();
    expect(posts()).toHaveLength(0);
    const [[url]] = tableSearches("provider-access");
    expect(searchParamsOf(url).has("organization")).toBe(false);
  });

  it("takes the state from the records of the selected plan only", async () => {
    const denyOfB = {
      ...consent("b1", "deny", "2026-11-05T10:00:00Z"),
      organization: [payerB],
    };
    serve([denyOfB]);
    const first = renderPage(payer);
    expect(
      await screen.findByText("Sharing with providers is currently on"),
    ).toBeInTheDocument();
    first.unmount();
    renderPage(payerB);
    expect(
      await screen.findByText(/Sharing with providers is currently off/),
    ).toBeInTheDocument();
  });

  it("searches the provider access records of the selected plan", async () => {
    serve([consent("c1", "permit", "2026-10-01T10:00:00Z")]);
    renderPage(payerB);
    await consentTable();
    const [[url]] = tableSearches("provider-access");
    expect(searchParamsOf(url).get("organization")).toBe(
      "Organization/payer-2",
    );
  });

  it("lists each provider access Consent in the order of the server, with the columns", async () => {
    const updated = "2026-10-03T08:15:30Z";
    const first = consent("c1", "deny", "2026-10-01T10:00:00Z");
    serve([
      { ...first, meta: { ...first.meta, lastUpdated: updated } },
      consent("c2", "permit", "2026-11-01T10:00:00Z"),
      {
        ...consent("c3", "deny", "2026-12-01T10:00:00Z", "payer-to-payer"),
        provision: {
          type: "deny",
          period: {
            start: "2026-12-01T10:00:00Z",
            end: "2026-12-15T10:00:00Z",
          },
        },
      } as Consent,
    ]);
    renderPage();
    const table = await consentTable();
    expect(screen.queryByText("Consent records")).toBeNull();
    expect(screen.queryByText("Earlier choices")).toBeNull();
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["ID", "Period", "Last updated", "Status", "Category", "Choice"]);
    const cellsOf = (target: HTMLElement) =>
      within(target)
        .getAllByRole("row")
        .slice(1)
        .map((row) =>
          within(row)
            .getAllByRole("cell")
            .map((cell) => cell.textContent),
        );
    const cells = cellsOf(table);
    expect(cells).toHaveLength(2);
    expect(cells[0].slice(1)).toEqual([
      "from 10/01/2026",
      formatInstant(updated),
      "active",
      "provider-access",
      "Stopped sharing (deny)",
    ]);
    expect(cells[1].slice(1)).toEqual([
      "from 11/01/2026",
      "",
      "active",
      "provider-access",
      "Started sharing (permit)",
    ]);
    const optIn = await waitFor(() => {
      const table = within(region(PAYER_TO_PAYER)).getAllByRole("table")[1];
      within(table).getByText("c3");
      return table;
    });
    expect(cellsOf(optIn)).toEqual([
      [
        "c3JSON",
        "",
        "12/01/2026 to 12/15/2026",
        "",
        "active",
        "payer-to-payer",
        "deny",
      ],
    ]);
    expect(
      screen.getByText(/^Sharing with providers is currently on/),
    ).toBeInTheDocument();
  });

  it("shows an inactive provider access Consent in the table, and the state does not change", async () => {
    serve([
      { ...consent("c1", "deny", "2026-11-01T10:00:00Z"), status: "inactive" },
    ]);
    renderPage();
    const table = await consentTable();
    const [row] = within(table).getAllByRole("row").slice(1);
    const cells = within(row).getAllByRole("cell");
    expect(cells[3]).toHaveTextContent("inactive");
    expect(cells[5]).toHaveTextContent(/^Stopped sharing \(deny\)$/);
    expect(
      screen.getByText("Sharing with providers is currently on"),
    ).toBeInTheDocument();
  });

  it("shows no Other records heading and no row for a Consent with neither category", async () => {
    serve([
      {
        resourceType: "Consent",
        id: "bare",
        status: "active",
        scope: { coding: [{ code: "patient-privacy" }] },
      } as unknown as Consent,
      consent("only-idscl", "permit", "2026-10-01T10:00:00Z", "IDSCL"),
    ]);
    renderPage();
    await settled();
    await within(region(PROVIDER)).findByText(
      "No choices on record. Sharing is on.",
    );
    await within(region(PAYER_TO_PAYER)).findByText("No opt-in on record.");
    expect(screen.queryByText(OTHER)).toBeNull();
    expect(screen.queryByText("bare")).toBeNull();
    expect(screen.queryByText("only-idscl")).toBeNull();
    expect(screen.queryByRole("region", { name: OTHER })).toBeNull();
  });

  it("shows the id of each earlier choice first, with a JSON button", async () => {
    serve([consent("c1", "deny", "2026-10-01T10:00:00Z")]);
    renderPage();
    const table = await consentTable();
    expect(within(table).getAllByRole("columnheader")[0]).toHaveTextContent(
      "ID",
    );
    const [row] = within(table).getAllByRole("row").slice(1);
    expect(within(row).getAllByRole("cell")[0]).toHaveTextContent(/^c1JSON$/);
    fireEvent.click(
      within(row).getByRole("button", { name: "View JSON of Consent/c1" }),
    );
    expect(screen.getByText("viewer Consent/c1")).toBeInTheDocument();
  });

  it("shows the type only for an earlier choice with no id", async () => {
    const { id: _id, ...noId } = consent("c1", "deny", "2026-10-01T10:00:00Z");
    serve([noId as Consent]);
    renderPage();
    const table = await consentTable();
    const [row] = within(table).getAllByRole("row").slice(1);
    expect(row).not.toHaveTextContent("undefined");
    expect(
      within(row).getByRole("button", { name: "View JSON of Consent" }),
    ).toBeInTheDocument();
  });

  it("shows no brackets for a choice with no provision type", async () => {
    const noType = {
      ...consent("c1", "permit", "2026-10-01T10:00:00Z"),
      provision: { period: { start: "2026-10-01T10:00:00Z" } },
    } as Consent;
    serve([noType]);
    renderPage();
    const table = await consentTable();
    const [row] = within(table).getAllByRole("row").slice(1);
    expect(row).toHaveTextContent("Started sharing");
    expect(row).not.toHaveTextContent("(");
  });

  it("shows a provider access Consent in its own section only", async () => {
    serve([consent("c1", "deny", "2026-10-01T10:00:00Z")]);
    renderPage();
    const table = await consentTable();
    expect(within(table).getByText("c1")).toBeInTheDocument();
    expect(
      within(region(PROVIDER)).getByRole("heading", {
        level: 4,
        name: "Provider access records (Consent)",
      }),
    ).toBeInTheDocument();
    expect(within(region(PAYER_TO_PAYER)).queryByText("c1")).toBeNull();
  });

  it("shows an active payer-to-payer Consent below the opt-in records heading only", async () => {
    serve([p2p("p1")]);
    renderPage();
    await settled();
    expect(
      within(region(PAYER_TO_PAYER)).getByRole("heading", {
        level: 4,
        name: "Opt-in records (Consent)",
      }),
    ).toBeInTheDocument();
    expect(
      await within(region(PAYER_TO_PAYER)).findByText("p1"),
    ).toBeInTheDocument();
    expect(within(region(PROVIDER)).queryByText("p1")).toBeNull();
    expect(screen.queryByRole("region", { name: OTHER })).toBeNull();
  });

  it("shows no other records region when each Consent counts for a state", async () => {
    serve([consent("c1", "deny", "2026-10-01T10:00:00Z"), p2p("p1")]);
    renderPage();
    await consentTable();
    await within(region(PAYER_TO_PAYER)).findByText("p1");
    expect(screen.queryByRole("region", { name: OTHER })).toBeNull();
    expect(screen.queryByRole("heading", { name: OTHER })).toBeNull();
  });

  it("shows each Consent in the table of its category, and none of another category", async () => {
    serve([
      consent("pa", "deny", "2026-10-01T10:00:00Z"),
      consent("pb", "permit", "2026-11-01T10:00:00Z"),
      p2p("pp"),
      consent("ot", "permit", "2026-10-03T10:00:00Z", "IDSCL"),
      { ...consent("ia", "deny", "2026-10-02T10:00:00Z"), status: "inactive" },
    ]);
    renderPage();
    await consentTable();
    await within(region(PAYER_TO_PAYER)).findByText("pp");
    for (const id of ["pa", "pb", "ia"]) {
      expect(within(region(PROVIDER)).getByText(id)).toBeInTheDocument();
      expect(within(region(PAYER_TO_PAYER)).queryByText(id)).toBeNull();
    }
    expect(within(region(PROVIDER)).queryByText("pp")).toBeNull();
    expect(screen.queryByText("ot")).toBeNull();
  });

  it("shows the opt-in records when the search for prior plans fails", async () => {
    fetchMock.mockImplementation((url) => {
      if (url.includes("/Coverage")) {
        return Promise.resolve(
          new Response("{}", { status: 500, statusText: "Server Error" }),
        );
      }
      if (url.includes("/Organization/")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ resourceType: "Organization", id: "payer-1" }),
          ),
        );
      }
      return Promise.resolve(bundle([p2p("p1")]));
    });
    renderPage();
    expect(
      await within(region(PAYER_TO_PAYER)).findByText(
        /FHIR request failed: 500/,
      ),
    ).toBeInTheDocument();
    expect(
      await within(region(PAYER_TO_PAYER)).findByText("p1"),
    ).toBeInTheDocument();
  });

  it("searches the provider access records by category", async () => {
    serve([consent("c1", "deny", "2026-10-01T10:00:00Z")]);
    renderPage();
    await consentTable();
    const [[url, init]] = tableSearches("provider-access");
    const params = searchParamsOf(url);
    expect(params.get("patient")).toBe("1");
    expect(params.get("category")).toBe(`${PURPOSE}|provider-access`);
    expect(params.get("_sort")).toBe("-_lastUpdated");
    expect(new Headers(init?.headers).get("Cache-Control")).toBe("no-cache");
  });

  it("shows the next page of the provider access records", async () => {
    const nextUrl = "http://localhost/fhir?_getpages=y&_getpagesoffset=50";
    serve([]);
    const base = fetchMock.getMockImplementation();
    fetchMock.mockImplementation((url, init) => {
      if (url === nextUrl) {
        return Promise.resolve(
          bundle([consent("second", "permit", "2026-11-01T10:00:00Z")]),
        );
      }
      if (searchParamsOf(url).get("category")?.endsWith("|provider-access")) {
        return Promise.resolve(
          bundle(
            [consent("first", "deny", "2026-10-01T10:00:00Z")],
            nextUrl,
            2,
          ),
        );
      }
      return base?.(url, init) as Promise<Response>;
    });
    renderPage();
    await settled();
    const provider = within(region(PROVIDER));
    expect(await provider.findByText("first")).toBeInTheDocument();
    fireEvent.click(provider.getByRole("button", { name: /Next/ }));
    expect(await provider.findByText("second")).toBeInTheDocument();
    expect(provider.queryByText("first")).toBeNull();
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe(nextUrl);
  });

  it("takes the state from a record on a later page", async () => {
    const nextUrl = "http://localhost/fhir?_getpages=x&_getpagesoffset=100";
    fetchMock.mockImplementation((url) => {
      if (url.includes("/Organization/")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ resourceType: "Organization", id: "payer-1" }),
          ),
        );
      }
      if (url.includes("/Coverage")) {
        return Promise.resolve(bundle([]));
      }
      if (url === nextUrl) {
        return Promise.resolve(
          bundle([consent("late", "deny", "2026-11-05T10:00:00Z")]),
        );
      }
      return Promise.resolve(bundle([p2p("p1")], nextUrl));
    });
    renderPage();
    expect(
      await screen.findByText(/Sharing with providers is currently off/),
    ).toBeInTheDocument();
  });
});
