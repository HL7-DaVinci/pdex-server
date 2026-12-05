import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ExplanationOfBenefit } from "fhir/r4";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PriorAuthList } from "./prior-auth-list";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    children,
  }: {
    to: string;
    params: { id: string };
    children: React.ReactNode;
  }) => <a href={to.replace("$id", params.id)}>{children}</a>,
}));

vi.mock("@/components/json-viewer-dialog", () => ({
  JsonViewerDialog: ({
    data,
  }: {
    data: { resourceType: string; id?: string };
  }) => <p>{`viewer ${data.resourceType}/${data.id}`}</p>,
}));

const fetchMock = vi.fn<(url: string) => Promise<Response>>();

const REVIEW = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition";

function eob(overrides: Partial<ExplanationOfBenefit>): ExplanationOfBenefit {
  return {
    resourceType: "ExplanationOfBenefit",
    id: "a1",
    status: "active",
    use: "preauthorization",
    outcome: "complete",
    type: { text: "professional" },
    patient: { reference: "Patient/1" },
    created: "2026-10-20",
    insurer: { display: "Acme Health" },
    provider: { display: "Dr. Requester" },
    insurance: [{ focal: true, coverage: { reference: "Coverage/c1" } }],
    ...overrides,
  } as ExplanationOfBenefit;
}

const approved = eob({
  id: "a1",
  preAuthRefPeriod: [{ start: "2026-11-01", end: "2027-04-30" }],
  item: [
    {
      sequence: 1,
      extension: [
        {
          url: "http://hl7.org/fhir/us/davinci-pas/StructureDefinition/extension-itemPreAuthIssueDate",
          valueDate: "2026-10-24",
        },
      ],
      productOrService: { text: "Physical therapy at home" },
      adjudication: [
        {
          category: { text: "x" },
          extension: [
            {
              url: `${REVIEW}/extension-reviewAction`,
              extension: [
                { url: "number", valueString: "LHP-AUTH-1" },
                {
                  url: `${REVIEW}/extension-reviewActionCode`,
                  valueCodeableConcept: { coding: [{ code: "A1" }] },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
});

const bare = eob({
  id: "b2",
  outcome: "queued",
  item: [{ sequence: 1, category: { text: "Imaging" } }],
} as unknown as Partial<ExplanationOfBenefit>);

function renderList() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <PriorAuthList memberId="1" />
    </QueryClientProvider>,
  );
}

function serve(resources: ExplanationOfBenefit[], next?: string) {
  fetchMock.mockImplementation(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          resourceType: "Bundle",
          type: "searchset",
          link: next ? [{ relation: "next", url: next }] : [],
          entry: resources.map((resource) => ({ resource })),
        }),
      ),
    ),
  );
}

describe("PriorAuthList", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a row of each column for a record", async () => {
    serve([approved]);
    renderList();
    const link = await screen.findByRole("link", {
      name: "Physical therapy at home",
    });
    expect(link).toHaveAttribute("href", "/patient/prior-authorizations/a1");
    const row = link.closest("tr");
    expect(row).toHaveTextContent("Approved (A1)");
    expect(row).toHaveTextContent("Dr. Requester");
    expect(row).toHaveTextContent("10/24/2026");
    expect(row).toHaveTextContent("11/01/2026 to 04/30/2027");
    expect(row).toHaveTextContent("LHP-AUTH-1");
  });

  it("uses the category when the item has no service, and Not provided for gaps", async () => {
    serve([bare]);
    renderList();
    const row = (await screen.findByRole("link", { name: "Imaging" })).closest(
      "tr",
    );
    expect(row).toHaveTextContent("Pending (queued)");
    expect(row?.textContent?.match(/Not provided/g)).toHaveLength(2);
  });

  it("pages with the next link of the Bundle", async () => {
    serve([approved], "http://x/next");
    renderList();
    await screen.findByRole("link", { name: "Physical therapy at home" });
    expect(fetchMock.mock.calls[0][0]).toContain("patient=1");
    serve([bare]);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("link", { name: "Imaging" });
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe("http://x/next");
  });

  it("shows the headers, the message in one row, and no pager when the list is empty", async () => {
    serve([]);
    renderList();
    const message = await screen.findByText("No prior authorizations found.");
    expect(message).toHaveRole("cell");
    expect(screen.getAllByRole("columnheader").length).toBeGreaterThan(1);
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  });

  it("shows the text for no data", async () => {
    serve([]);
    renderList();
    expect(
      await screen.findByText("No prior authorizations found."),
    ).toBeInTheDocument();
  });

  it("shows the id of each record first, with a JSON button", async () => {
    serve([approved]);
    renderList();
    const row = (
      await screen.findByRole("link", { name: "Physical therapy at home" })
    ).closest("tr") as HTMLElement;
    expect(screen.getAllByRole("columnheader")[0]).toHaveTextContent("ID");
    expect(within(row).getAllByRole("cell")[0]).toHaveTextContent(/^a1JSON$/);
    fireEvent.click(
      within(row).getByRole("button", {
        name: "View JSON of ExplanationOfBenefit/a1",
      }),
    );
    expect(
      screen.getByText("viewer ExplanationOfBenefit/a1"),
    ).toBeInTheDocument();
  });

  it("shows the type only for a record with no id", async () => {
    const { id: _id, ...noId } = bare;
    serve([noId as ExplanationOfBenefit]);
    renderList();
    const row = (await screen.findByRole("link", { name: "Imaging" })).closest(
      "tr",
    );
    expect(row).not.toHaveTextContent("undefined");
    expect(
      within(row as HTMLElement).getByRole("button", {
        name: "View JSON of ExplanationOfBenefit",
      }),
    ).toBeInTheDocument();
  });

  it("shows the service with its code, one time when the code is the text", async () => {
    serve([
      eob({
        id: "c1",
        item: [
          {
            sequence: 1,
            productOrService: {
              coding: [{ code: "97110", display: "Therapeutic exercises" }],
            },
          },
        ],
      } as unknown as Partial<ExplanationOfBenefit>),
      eob({
        id: "c2",
        item: [
          { sequence: 1, productOrService: { coding: [{ code: "99213" }] } },
        ],
      } as unknown as Partial<ExplanationOfBenefit>),
    ]);
    renderList();
    expect(
      await screen.findByRole("link", {
        name: "Therapeutic exercises (97110)",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "99213" })).toBeInTheDocument();
  });

  it("searches the prior authorizations only and has no Use column", async () => {
    serve([approved]);
    renderList();
    await screen.findAllByRole("link");
    expect(fetchMock.mock.calls[0][0]).toContain("use=preauthorization");
    const headers = screen
      .getAllByRole("columnheader")
      .map((header) => header.textContent);
    expect(headers.slice(0, 2)).toEqual(["ID", "Service"]);
  });

  it("shows two records that have no id", async () => {
    const { id: _id, ...noId } = bare;
    serve([
      noId as ExplanationOfBenefit,
      {
        ...noId,
        item: [{ sequence: 1, category: { text: "Second" } }],
      } as ExplanationOfBenefit,
    ]);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    renderList();
    await screen.findByRole("link", { name: "Second" });
    expect(screen.getAllByRole("row")).toHaveLength(3);
    const warned = errors.mock.calls.some((call) =>
      call.some((arg) => String(arg).includes("same key")),
    );
    errors.mockRestore();
    expect(warned).toBe(false);
  });
});
