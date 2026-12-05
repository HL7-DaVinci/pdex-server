import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ExplanationOfBenefit } from "fhir/r4";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PriorAuthDetail } from "./prior-auth-detail";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}));

vi.mock("@/components/json-viewer-dialog", () => ({
  JsonViewerDialog: ({
    data,
  }: {
    data: { resourceType: string; id: string };
  }) => <p>{`viewer ${data.resourceType}/${data.id}`}</p>,
}));

const fetchMock = vi.fn<(url: string) => Promise<Response>>();

const PDEX = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition";
const PAS = "http://hl7.org/fhir/us/davinci-pas/StructureDefinition";
const DISCRIMINATOR =
  "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/PDexAdjudicationDiscriminator";

const slice = (code: string) => ({
  coding: [{ system: DISCRIMINATOR, code }],
});

function reviewExtension(code: string, number?: string, display?: string) {
  return {
    url: `${PDEX}/extension-reviewAction`,
    extension: [
      ...(number ? [{ url: "number", valueString: number }] : []),
      {
        url: `${PDEX}/extension-reviewActionCode`,
        valueCodeableConcept: { coding: [{ code, display }] },
      },
    ],
  };
}

const base = {
  resourceType: "ExplanationOfBenefit",
  status: "active",
  use: "preauthorization",
  type: { text: "professional" },
  patient: { reference: "Patient/1" },
  created: "2026-10-20T10:15:00-05:00",
  outcome: "complete",
  insurance: [{ focal: true, coverage: { reference: "Coverage/c1" } }],
};

const approved = {
  ...base,
  id: "ok",
  insurer: { reference: "Organization/payer" },
  provider: { display: "Dr. Requester" },
  facility: { display: "Mercy Hospital" },
  careTeam: [
    { sequence: 1, provider: { display: "Dr. Care" } },
    { sequence: 2, provider: { display: "Dr. Second" } },
  ],
  preAuthRefPeriod: [{ start: "2026-11-01", end: "2027-04-30" }],
  supportingInfo: [
    {
      sequence: 1,
      category: { text: "info" },
      valueReference: {
        reference: "DocumentReference/d1",
        display: "Referral letter",
      },
    },
    {
      sequence: 2,
      category: { text: "info" },
      valueReference: { reference: "DocumentReference/d2" },
    },
    {
      sequence: 3,
      category: { text: "info" },
      valueReference: {
        reference: "Observation/o1",
        display: "Not a document",
      },
    },
  ],
  total: [
    {
      category: { text: "Benefit" },
      amount: { value: 250, currency: "USD" },
      extension: [
        {
          url: `${PDEX}/PriorAuthorizationUtilization`,
          valueQuantity: { value: 4 },
        },
      ],
    },
  ],
  item: [
    {
      sequence: 1,
      extension: [
        {
          url: `${PAS}/extension-itemPreAuthIssueDate`,
          valueDate: "2026-10-24",
        },
      ],
      category: { text: "Physical therapy" },
      productOrService: { text: "Physical therapy at home" },
      adjudication: [
        {
          category: slice("allowedunits"),
          value: 12,
          extension: [
            reviewExtension("A1", "LHP-AUTH-1", "Certified in total"),
          ],
        },
        { category: slice("consumedunits"), value: 4 },
      ],
    },
  ],
} as unknown as ExplanationOfBenefit;

const denied = {
  ...base,
  id: "no",
  insurer: { display: "Acme Health" },
  provider: { display: "Dr. Requester" },
  adjudication: [
    {
      category: { text: "review" },
      extension: [reviewExtension("A3", "LHP-AUTH-2", "Not certified")],
    },
  ],
  item: [
    {
      sequence: 1,
      productOrService: { text: "MRI" },
      adjudication: [
        { category: slice("allowedunits"), value: 0 },
        {
          category: slice("denialreason"),
          reason: { coding: [{ display: "Not medically necessary" }] },
        },
        {
          category: { text: "review" },
          extension: [reviewExtension("A3")],
        },
      ],
    },
  ],
} as unknown as ExplanationOfBenefit;

const pending = {
  ...base,
  id: "wait",
  outcome: "queued",
  insurer: { display: "Acme Health" },
  provider: { display: "Dr. Requester" },
  adjudication: [
    {
      category: { text: "review" },
      extension: [
        {
          url: `${PDEX}/base-ext-when-adjudicated`,
          valueDateTime: "2026-10-22T08:00:00Z",
        },
      ],
    },
  ],
  item: [
    {
      sequence: 1,
      extension: [
        {
          url: `${PAS}/extension-itemPreAuthPeriod`,
          valuePeriod: { start: "2026-12-01", end: "2027-01-31" },
        },
      ],
      productOrService: { text: "Surgery" },
      adjudication: [
        {
          category: { text: "review" },
          extension: [reviewExtension("A4", "LHP-AUTH-3")],
        },
      ],
    },
  ],
} as unknown as ExplanationOfBenefit;

const empty = {
  ...base,
  id: "gap",
  outcome: "",
  item: [{ sequence: 1, productOrService: { text: "Surgery" } }],
} as unknown as ExplanationOfBenefit;

function reply(body: object, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
}

function serve(eob: ExplanationOfBenefit) {
  fetchMock.mockImplementation((url) => {
    const path = new URL(String(url), window.location.origin).pathname;
    if (path.endsWith(`/ExplanationOfBenefit/${eob.id}`)) return reply(eob);
    if (path.endsWith("/Organization/payer")) {
      return reply({ resourceType: "Organization", name: "Read Payer Inc" });
    }
    if (path.endsWith("/Coverage/c1")) {
      return reply({
        resourceType: "Coverage",
        class: [
          {
            type: { coding: [{ code: "plan" }] },
            value: "P",
            name: "Gold Plan",
          },
        ],
      });
    }
    return reply({ resourceType: "OperationOutcome", issue: [] }, 404);
  });
}

function renderDetail(id: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <PriorAuthDetail id={id} />
    </QueryClientProvider>,
  );
}

function section(name: string) {
  return screen
    .getByRole("heading", { name })
    .closest("section") as HTMLElement;
}

describe("PriorAuthDetail", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the status, the payer text, the number, the dates and the parties", async () => {
    serve(approved);
    renderDetail("ok");
    await screen.findByRole("heading", { name: "Status" });
    expect(section("Status")).toHaveTextContent("Approved");
    expect(section("Status")).toHaveTextContent("Certified in total");
    expect(section("Status")).toHaveTextContent("statusactive");
    expect(section("Status")).toHaveTextContent("outcomecomplete");
    expect(section("Status")).toHaveTextContent("review action codeA1");
    expect(section("Authorization number")).toHaveTextContent("LHP-AUTH-1");
    const dates = section("Dates");
    expect(dates).toHaveTextContent("Requested10/20/2026");
    expect(dates).toHaveTextContent("Decided10/24/2026");
    expect(dates).toHaveTextContent("Valid from11/01/2026");
    expect(dates).toHaveTextContent("Valid to04/30/2027");
    const parties = section("Parties");
    expect(await within(parties).findByText("Read Payer Inc")).toBeVisible();
    expect(parties).toHaveTextContent("Dr. Requester");
    expect(parties).toHaveTextContent("Mercy Hospital");
    expect(parties).toHaveTextContent("Dr. Care");
    expect(parties).toHaveTextContent("Dr. Second");
    expect(await within(parties).findByText("Gold Plan")).toBeVisible();
  });

  it("shows each item, the totals with the units used, and the documents", async () => {
    serve(approved);
    renderDetail("ok");
    const row = (await screen.findByText("Physical therapy at home")).closest(
      "tr",
    );
    expect(row).toHaveTextContent("Physical therapy");
    const cells = within(row as HTMLElement).getAllByRole("cell");
    expect(cells[2]).toHaveTextContent(/^12$/);
    expect(cells[3]).toHaveTextContent(/^4$/);
    expect(cells[4]).toHaveTextContent("Approved (A1)");
    const totals = section("Totals");
    expect(totals).toHaveTextContent("Benefit");
    expect(totals).toHaveTextContent("250 USD");
    expect(within(totals).getAllByRole("cell").at(-1)).toHaveTextContent("4");
    const documents = section("Documents");
    expect(documents).toHaveTextContent(
      "Referral letter (DocumentReference/d1)",
    );
    expect(documents).toHaveTextContent(/DocumentReference\/d2$/);
    expect(documents).not.toHaveTextContent("Not a document");
  });

  it("shows Not provided for totals with no units used, and no number block with no number", async () => {
    serve({
      ...approved,
      id: "bare",
      total: [{ category: { text: "Benefit" }, amount: { value: 1 } }],
      item: [{ sequence: 1, productOrService: { text: "Surgery" } }],
    } as unknown as ExplanationOfBenefit);
    renderDetail("bare");
    await screen.findByText("Surgery");
    expect(
      within(section("Totals")).getAllByRole("cell").at(-1),
    ).toHaveTextContent("Not provided");
    expect(
      screen.queryByRole("heading", { name: "Authorization number" }),
    ).not.toBeInTheDocument();
  });

  it("shows the reasons of a denial and the decision of the item", async () => {
    serve(denied);
    renderDetail("no");
    const row = (await screen.findByText("MRI")).closest("tr");
    expect(row).toHaveTextContent("Denied (A3)");
    expect(row).toHaveTextContent("Not medically necessary");
    expect(
      within(row as HTMLElement).getAllByRole("cell")[2],
    ).toHaveTextContent(/^0$/);
    expect(section("Status")).toHaveTextContent("Denied");
    expect(section("Authorization number")).toHaveTextContent("LHP-AUTH-2");
  });

  it("shows Not provided for the reason of a denied item only", async () => {
    serve({
      ...approved,
      id: "mixed",
      item: [
        {
          sequence: 1,
          productOrService: { text: "Approved service" },
          adjudication: [
            { category: { text: "r" }, extension: [reviewExtension("A1")] },
          ],
        },
        {
          sequence: 2,
          productOrService: { text: "Denied service" },
          adjudication: [
            { category: { text: "r" }, extension: [reviewExtension("A3")] },
          ],
        },
      ],
    } as unknown as ExplanationOfBenefit);
    renderDetail("mixed");
    const approvedRow = (await screen.findByText("Approved service")).closest(
      "tr",
    );
    const deniedRow = screen.getByText("Denied service").closest("tr");
    expect(section("Status")).toHaveTextContent("Decided by item");
    expect(deniedRow).toHaveTextContent("Not provided");
    const reasonCell = (row: HTMLElement | null) =>
      within(row as HTMLElement)
        .getAllByRole("cell")
        .at(-1);
    expect(reasonCell(approvedRow)).toBeEmptyDOMElement();
    expect(reasonCell(deniedRow)).toHaveTextContent("Not provided");
  });

  it("shows Not provided for a denial with no reason", async () => {
    serve({
      ...denied,
      item: [{ sequence: 1, productOrService: { text: "MRI" } }],
    });
    renderDetail("no");
    await screen.findByText("MRI");
    expect(section("Reason of the denial")).toHaveTextContent("Not provided");
  });

  it("uses the fallback elements for the decision date and the validity period", async () => {
    serve(pending);
    renderDetail("wait");
    await screen.findByRole("heading", { name: "Dates" });
    const dates = section("Dates");
    expect(dates).toHaveTextContent("Decided10/22/2026");
    expect(dates).toHaveTextContent("Valid from12/01/2026");
    expect(dates).toHaveTextContent("Valid to01/31/2027");
    expect(section("Status")).toHaveTextContent("Pending");
    expect(section("Authorization number")).toHaveTextContent("LHP-AUTH-3");
  });

  it("shows Not provided for fields with no value", async () => {
    serve(empty);
    renderDetail("gap");
    const row = (await screen.findByText("Surgery")).closest("tr");
    expect(row?.textContent?.match(/Not provided/g)).toHaveLength(2);
    expect(section("Status")).toHaveTextContent("Not provided");
    expect(section("Dates")).toHaveTextContent("DecidedNot provided");
    expect(section("Dates")).toHaveTextContent("Valid fromNot provided");
    expect(section("Dates")).toHaveTextContent("Valid toNot provided");
  });

  it("shows the id of the record in the title line, with a JSON button", async () => {
    serve(approved);
    renderDetail("ok");
    const title = (
      await screen.findByRole("heading", { name: "Prior authorization" })
    ).parentElement as HTMLElement;
    expect(title).toHaveTextContent("ExplanationOfBenefit/ok");
    fireEvent.click(
      within(title).getByRole("button", {
        name: "View JSON of ExplanationOfBenefit/ok",
      }),
    );
    expect(screen.getByText("viewer ExplanationOfBenefit/ok")).toBeVisible();
    expect(screen.queryByRole("button", { name: "View FHIR" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "FHIR" })).toBeNull();
  });

  it("shows the raw status and outcome when there is no review code", async () => {
    serve(empty);
    renderDetail("gap");
    await screen.findByRole("heading", { name: "Status" });
    expect(section("Status")).toHaveTextContent("statusactive");
    expect(section("Status")).not.toHaveTextContent("review action code");
    expect(section("Status")).not.toHaveTextContent("undefined");
  });

  it("shows the type only for a record with no id", async () => {
    const { id: _id, ...noId } = approved;
    fetchMock.mockImplementation(() => reply(noId));
    renderDetail("ok");
    const title = (
      await screen.findByRole("heading", { name: "Prior authorization" })
    ).parentElement as HTMLElement;
    expect(title).not.toHaveTextContent("undefined");
    expect(title).not.toHaveTextContent("ExplanationOfBenefit/");
    fireEvent.click(
      within(title).getByRole("button", {
        name: "View JSON of ExplanationOfBenefit",
      }),
    );
    expect(screen.getByText(/^viewer ExplanationOfBenefit/)).toBeVisible();
  });

  it("shows the codes of the items, the reasons, and the totals", async () => {
    serve({
      ...denied,
      id: "coded",
      total: [
        {
          category: {
            coding: [{ code: "benefit", display: "Benefit amount" }],
          },
        },
      ],
      adjudication: [
        ...(denied.adjudication ?? []),
        {
          category: slice("denialreason"),
          reason: {
            coding: [{ code: "R1", display: "Request reason" }],
          },
        },
      ],
      item: [
        {
          sequence: 1,
          category: { coding: [{ code: "PT" }] },
          productOrService: {
            coding: [{ code: "97110", display: "Therapeutic exercises" }],
          },
          adjudication: [
            {
              category: slice("denialreason"),
              reason: { coding: [{ code: "N1", display: "Not necessary" }] },
            },
          ],
        },
      ],
    } as unknown as ExplanationOfBenefit);
    renderDetail("coded");
    const row = (
      await screen.findByText("Therapeutic exercises (97110)")
    ).closest("tr");
    const cells = within(row as HTMLElement).getAllByRole("cell");
    expect(cells[0]).toHaveTextContent(/^PT$/);
    expect(cells[5]).toHaveTextContent("Not necessary (N1)");
    expect(section("Totals")).toHaveTextContent("Benefit amount (benefit)");
    expect(section("Reason of the denial")).toHaveTextContent(
      "Request reason (R1)",
    );
  });

  it("shows the reference text beside the name of each party", async () => {
    serve(approved);
    renderDetail("ok");
    await screen.findByRole("heading", { name: "Parties" });
    const parties = section("Parties");
    expect(await within(parties).findByText("Read Payer Inc")).toBeVisible();
    expect(parties).toHaveTextContent("Organization/payer");
    expect(parties).toHaveTextContent("Coverage/c1");
    expect(within(parties).getAllByText("Organization/payer")).toHaveLength(1);
  });

  it("shows an absolute URL and a urn:uuid reference as text with no request", async () => {
    const urn = "urn:uuid:11111111-1111-1111-1111-111111111111";
    const url = "http://other.example/fhir/Organization/x";
    serve({
      ...approved,
      id: "abs",
      insurer: { reference: urn },
      provider: { reference: url },
    } as unknown as ExplanationOfBenefit);
    renderDetail("abs");
    const parties = (
      await screen.findByRole("heading", { name: "Parties" })
    ).closest("section") as HTMLElement;
    expect(within(parties).getAllByText(urn)).toHaveLength(1);
    expect(within(parties).getAllByText(url)).toHaveLength(1);
    expect(within(parties).queryByRole("link")).toBeNull();
    const requested = fetchMock.mock.calls.map(([u]) => String(u));
    expect(requested.some((u) => u.includes("11111111"))).toBe(false);
    expect(requested.some((u) => u.includes("other.example"))).toBe(false);
    expect(requested.some((u) => u.endsWith("/Organization/x"))).toBe(false);
  });

  it("shows a loading text that is a status", () => {
    fetchMock.mockImplementation(() => new Promise<Response>(() => {}));
    renderDetail("ok");
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
  });

  it("shows a record with use claim, with the use on the page", async () => {
    serve({ ...approved, use: "claim" } as ExplanationOfBenefit);
    renderDetail("ok");
    await screen.findByRole("heading", { name: "Status" });
    expect(section("Status")).toHaveTextContent("useclaim");
    expect(
      screen.queryByText("Prior authorization not found"),
    ).not.toBeInTheDocument();
  });

  it("shows a record of another patient, with that patient reference", async () => {
    serve({
      ...approved,
      patient: { reference: "Patient/2" },
    } as ExplanationOfBenefit);
    renderDetail("ok");
    await screen.findByRole("heading", { name: "Parties" });
    const parties = section("Parties");
    expect(parties).toHaveTextContent("PatientPatient/2");
    expect(
      screen.queryByText("Prior authorization not found"),
    ).not.toBeInTheDocument();
  });

  it("shows the patient as the first line of the parties", async () => {
    serve(approved);
    renderDetail("ok");
    await screen.findByRole("heading", { name: "Parties" });
    const [first] = section("Parties").querySelectorAll("dt");
    expect(first).toHaveTextContent("Patient");
  });

  it("shows a record with no use and no patient, with no empty brackets", async () => {
    const { use: _use, patient: _patient, ...rest } = approved;
    serve(rest as unknown as ExplanationOfBenefit);
    renderDetail("ok");
    await screen.findByRole("heading", { name: "Parties" });
    const fieldNames = Array.from(
      section("Status").querySelectorAll("dt"),
      (dt) => dt.textContent,
    );
    expect(fieldNames).not.toContain("use");
    expect(fieldNames).toContain("status");
    expect(section("Parties")).not.toHaveTextContent("Patient");
    expect(document.body).not.toHaveTextContent("undefined");
    expect(document.body).not.toHaveTextContent("()");
  });

  it("accepts an absolute patient reference with a version", async () => {
    serve({
      ...approved,
      patient: { reference: "http://x/fhir/Patient/1/_history/3" },
    } as ExplanationOfBenefit);
    renderDetail("ok");
    expect(
      await screen.findByRole("heading", { name: "Status" }),
    ).toBeInTheDocument();
  });

  it("shows a record with no coverage reference and a total with no amount", async () => {
    serve({
      ...approved,
      insurance: [{ focal: true }],
      total: [{ category: { text: "Benefit" } }],
    } as unknown as ExplanationOfBenefit);
    renderDetail("ok");
    expect(
      await screen.findByRole("heading", { name: "Totals" }),
    ).toBeInTheDocument();
  });

  it("shows not found with a link to the list for a 404", async () => {
    fetchMock.mockImplementation(() =>
      reply({ resourceType: "OperationOutcome", issue: [] }, 404),
    );
    renderDetail("missing");
    expect(
      await screen.findByText("Prior authorization not found"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to prior authorizations" }),
    ).toHaveAttribute("href", "/patient/prior-authorizations");
  });

  it("shows a document display that equals its reference one time", async () => {
    serve({
      ...approved,
      id: "doc",
      supportingInfo: [
        {
          sequence: 1,
          category: { text: "info" },
          valueReference: {
            reference: "DocumentReference/d9",
            display: "DocumentReference/d9",
          },
        },
      ],
    } as unknown as ExplanationOfBenefit);
    renderDetail("doc");
    await screen.findByRole("heading", { name: "Documents" });
    expect(section("Documents")).toHaveTextContent(
      /^DocumentsDocumentReference\/d9$/,
    );
  });
});
