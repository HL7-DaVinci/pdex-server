import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { Bundle } from "fhir/r4";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppQueryClient } from "@/lib/query-client";
import { PatientRecord } from "./patient-record";

vi.mock("@/components/json-viewer-dialog", () => ({
  JsonViewerDialog: ({
    data,
  }: {
    data: { resourceType: string; id?: string };
  }) => <p>{`viewer ${data.resourceType}/${data.id}`}</p>,
}));

const fetchMock = vi.fn<(url: string) => Promise<Response>>();

function bundle(resources: object[], next = false): Bundle {
  return {
    resourceType: "Bundle",
    type: "searchset",
    link: next ? [{ relation: "next", url: "http://x/next" }] : [],
    entry: resources.map((resource) => ({ resource })) as Bundle["entry"],
  };
}

function reply(body: object, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
}

/** Answers each search by resource type, from a map of Bundles. */
function serve(
  bundles: Record<string, Bundle>,
  refuseRevinclude: (type: string) => boolean = () => false,
) {
  fetchMock.mockImplementation((url) => {
    const parsed = new URL(String(url), window.location.origin);
    const type = parsed.pathname.split("/").pop() ?? "";
    if (parsed.searchParams.has("_revinclude") && refuseRevinclude(type)) {
      return reply({ resourceType: "OperationOutcome", issue: [] }, 403);
    }
    return reply(bundles[type] ?? bundle([]));
  });
}

function urlsOf(type: string) {
  return fetchMock.mock.calls
    .map(([url]) => new URL(String(url), window.location.origin))
    .filter((url) => url.pathname.endsWith(`/${type}`));
}

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

function renderRecord(
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  }),
) {
  return render(
    <QueryClientProvider client={queryClient}>
      <PatientRecord memberId="1" />
    </QueryClientProvider>,
  );
}

function openTab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }));
}

const provenance = {
  resourceType: "Provenance",
  id: "p1",
  target: [{ reference: "Encounter/e1" }],
  recorded: "2024-03-05T10:00:00Z",
  agent: [
    {
      type: { coding: [{ code: "author" }] },
      who: { display: "Dr. Who" },
    },
  ],
};

const visits = bundle([
  {
    resourceType: "Encounter",
    id: "e1",
    status: "finished",
    class: { code: "AMB" },
    type: [{ text: "Office visit" }],
    period: { start: "2024-03-05" },
    serviceProvider: { display: "Mercy Hospital" },
  },
  {
    resourceType: "Encounter",
    id: "e2",
    status: "finished",
    class: { code: "AMB" },
    type: [{ text: "Lab visit" }],
    period: { start: "2024-02-01" },
    participant: [{ individual: { display: "Dr. Participant" } }],
  },
  provenance,
]);

describe("PatientRecord", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("has the four tabs", async () => {
    serve({});
    renderRecord();
    for (const name of ["Coverage", "Visits", "Conditions", "Medications"]) {
      expect(screen.getByRole("tab", { name })).toBeInTheDocument();
    }
    expect(await screen.findByText("No coverage found.")).toBeInTheDocument();
  });

  it("shows the coverage columns", async () => {
    serve({
      Coverage: bundle([
        {
          resourceType: "Coverage",
          id: "c1",
          status: "active",
          beneficiary: { reference: "Patient/1" },
          payor: [{ display: "Acme Health" }],
          subscriberId: "S-1",
          class: [
            {
              type: { coding: [{ code: "plan" }] },
              value: "P-9",
              name: "Gold Plan",
            },
          ],
          period: { start: "2024-01-01", end: "2024-12-31" },
        },
      ]),
    });
    renderRecord();
    const row = (await screen.findByText("Gold Plan")).closest("tr");
    expect(row).toHaveTextContent("Acme Health");
    expect(row).toHaveTextContent("S-1");
    expect(row).toHaveTextContent("01/01/2024");
    expect(row).toHaveTextContent("12/31/2024");
    expect(row).toHaveTextContent("active");
    expect(row).not.toHaveTextContent("Active");
  });

  it("shows only the start of a period as from, and the stored status code", async () => {
    serve({
      Coverage: bundle([
        {
          resourceType: "Coverage",
          id: "c1",
          status: "draft",
          beneficiary: { reference: "Patient/1" },
          payor: [{ display: "Acme Health" }],
          type: { text: "HMO" },
          period: { start: "2026-01-01" },
        },
      ]),
    });
    renderRecord();
    const row = (await screen.findByText("HMO")).closest("tr");
    expect(row).toHaveTextContent("from 01/01/2026");
    expect(row).toHaveTextContent("draft");
  });

  it("shows a Coverage with no payor and a class with no type", async () => {
    serve({
      Coverage: bundle([
        {
          resourceType: "Coverage",
          id: "c1",
          status: "active",
          beneficiary: { reference: "Patient/1" },
          type: { text: "PPO" },
          class: [{ value: "G1" }],
        },
      ]),
    });
    renderRecord();
    expect(await screen.findByText("PPO")).toBeInTheDocument();
  });

  it("shows the stored status code on the other tabs", async () => {
    serve({
      Encounter: bundle([
        {
          resourceType: "Encounter",
          id: "e1",
          status: "in-progress",
          class: { code: "AMB" },
          type: [{ text: "Office visit" }],
        },
      ]),
      Condition: bundle([
        {
          resourceType: "Condition",
          id: "k1",
          subject: { reference: "Patient/1" },
          code: { text: "Asthma" },
          clinicalStatus: {
            coding: [{ code: "active", display: "Active now" }],
          },
        },
        {
          resourceType: "Condition",
          id: "k2",
          subject: { reference: "Patient/1" },
          code: { text: "Eczema" },
          clinicalStatus: { coding: [{ code: "on-hold" }] },
        },
      ]),
      MedicationRequest: bundle([
        {
          resourceType: "MedicationRequest",
          id: "m1",
          status: "on-hold",
          intent: "order",
          subject: { reference: "Patient/1" },
          medicationCodeableConcept: { text: "Drug A" },
        },
      ]),
      MedicationDispense: bundle([
        {
          resourceType: "MedicationDispense",
          id: "d1",
          status: "in-progress",
          subject: { reference: "Patient/1" },
          medicationCodeableConcept: { text: "Drug B" },
        },
      ]),
    });
    renderRecord();
    openTab("Visits");
    expect(
      (await screen.findByText("Office visit")).closest("tr"),
    ).toHaveTextContent("in-progress");
    openTab("Conditions");
    expect((await screen.findByText("Asthma")).closest("tr")).toHaveTextContent(
      "active",
    );
    expect(screen.getByText("Eczema").closest("tr")).toHaveTextContent(
      "on-hold",
    );
    openTab("Medications");
    expect((await screen.findByText("Drug A")).closest("tr")).toHaveTextContent(
      "on-hold",
    );
    expect(screen.getByText("Drug B").closest("tr")).toHaveTextContent(
      "in-progress",
    );
  });

  it("shows a row for each visit with its source and provider", async () => {
    serve({ Encounter: visits });
    renderRecord();
    openTab("Visits");
    const first = (await screen.findByText("Office visit")).closest("tr");
    expect(first).toHaveTextContent("Mercy Hospital");
    expect(first).toHaveTextContent("Dr. Who");
    const second = screen.getByText("Lab visit").closest("tr");
    expect(second).toHaveTextContent("Dr. Participant");
    expect(second).toHaveTextContent("No source recorded");
    expect(urlsOf("Encounter")[0].searchParams.get("_sort")).toBe("-date");
  });

  it("shows the text for no data when a search has no result", async () => {
    serve({});
    renderRecord();
    openTab("Conditions");
    expect(await screen.findByText("No conditions found.")).toBeInTheDocument();
  });

  it("shows the records with Source not available after a 403 on the revinclude", async () => {
    serve({ Encounter: visits }, (type) => type === "Encounter");
    renderRecord();
    openTab("Visits");
    const row = (await screen.findByText("Office visit")).closest("tr");
    expect(row).toHaveTextContent("Source not available");
    expect(urlsOf("Encounter")).toHaveLength(2);
  });

  it("asks again with no revinclude after a 403, with no error text", async () => {
    serve({ Encounter: visits }, (type) => type === "Encounter");
    renderRecord();
    openTab("Visits");
    await screen.findByText("Office visit");
    const urls = urlsOf("Encounter");
    expect(urls).toHaveLength(2);
    expect(urls[0].searchParams.get("_revinclude")).toBe("Provenance:target");
    expect(urls[1].searchParams.has("_revinclude")).toBe(false);
    expect(screen.queryByText(/FHIR request failed/)).toBeNull();
  });

  it("shows an error for a 403 when no revinclude was sent", async () => {
    fetchMock.mockImplementation(() =>
      reply({ resourceType: "OperationOutcome", issue: [] }, 403),
    );
    renderRecord();
    openTab("Visits");
    expect(await screen.findByText(/FHIR request failed: 403/)).toBeVisible();
    expect(urlsOf("Encounter")).toHaveLength(2);
  });

  it("shows no toast for the 403 on the revinclude, and one for a 403 without it", async () => {
    toastError.mockReset();
    serve({ Encounter: visits }, (type) => type === "Encounter");
    renderRecord(createAppQueryClient());
    openTab("Visits");
    await screen.findByText("Office visit");
    const urls = urlsOf("Encounter");
    expect(urls).toHaveLength(2);
    expect(urls[0].searchParams.get("_revinclude")).toBe("Provenance:target");
    expect(toastError).not.toHaveBeenCalled();

    toastError.mockReset();
    fetchMock.mockImplementation(() =>
      reply({ resourceType: "OperationOutcome", issue: [] }, 403),
    );
    renderRecord(createAppQueryClient());
    fireEvent.mouseDown(screen.getAllByRole("tab", { name: "Conditions" })[1]);
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(toastError.mock.calls[0][0]).toMatch(/failed \(403\)$/);
  });

  it("counts only the visits in the shown number, not the Provenance", async () => {
    serve({ Encounter: { ...visits, total: 7 } });
    renderRecord();
    openTab("Visits");
    await screen.findByText("Office visit");
    expect(screen.getByText("Showing 2 of 7")).toBeInTheDocument();
  });

  it("pages a table with the next link, and keeps a pager for each table", async () => {
    fetchMock.mockImplementation((url) => {
      const parsed = new URL(String(url), window.location.origin);
      const type = parsed.pathname.split("/").pop();
      if (parsed.pathname.endsWith("/next-page")) {
        return reply(bundle([]));
      }
      if (type === "MedicationRequest" || type === "MedicationDispense") {
        return reply({
          ...bundle([], false),
          link: [{ relation: "next", url: `http://x/${type}/next-page` }],
          total: 120,
        });
      }
      return reply(bundle([]));
    });
    renderRecord();
    openTab("Medications");
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("button", { name: "Next" })
          .filter((button) => !(button as HTMLButtonElement).disabled),
      ).toHaveLength(2),
    );
    const [first, second] = screen.getAllByLabelText("Per page:");
    expect(first.id).not.toBe(second.id);
    fireEvent.click(screen.getAllByRole("button", { name: "Next" })[0]);
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).endsWith("/MedicationRequest/next-page"),
        ),
      ).toBe(true),
    );
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).endsWith("/MedicationDispense/next-page"),
      ),
    ).toBe(false);
  });

  it("shows the Prescribed and Dispensed tables with the medication names", async () => {
    serve({
      med1: {
        resourceType: "Medication",
        id: "med1",
        code: { text: "Read by id name" },
      } as unknown as Bundle,
      MedicationRequest: bundle([
        {
          resourceType: "MedicationRequest",
          id: "m1",
          status: "active",
          intent: "order",
          subject: { reference: "Patient/1" },
          medicationCodeableConcept: {
            text: "Text name",
            coding: [{ display: "Display name", code: "C1" }],
          },
        },
        {
          resourceType: "MedicationRequest",
          id: "m2",
          status: "active",
          intent: "order",
          subject: { reference: "Patient/1" },
          medicationCodeableConcept: {
            coding: [{ display: "Display only", code: "C2" }],
          },
        },
        {
          resourceType: "MedicationRequest",
          id: "m3",
          status: "active",
          intent: "order",
          subject: { reference: "Patient/1" },
          medicationCodeableConcept: { coding: [{ code: "C3" }] },
        },
        {
          resourceType: "MedicationRequest",
          id: "m4",
          status: "active",
          intent: "order",
          subject: { reference: "Patient/1" },
          medicationReference: { reference: "Medication/med1" },
        },
      ]),
      MedicationDispense: bundle([
        {
          resourceType: "MedicationDispense",
          id: "d1",
          status: "completed",
          subject: { reference: "Patient/1" },
          medicationCodeableConcept: { text: "Dispensed drug" },
          whenHandedOver: "2024-04-01",
        },
      ]),
    });
    renderRecord();
    openTab("Medications");
    await screen.findByText("Dispensed drug");
    expect(
      screen.getByRole("heading", { name: /Prescribed/, level: 3 }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /Dispensed/, level: 3 }),
    ).toBeInTheDocument();
    const tables = screen.getAllByRole("table");
    expect(tables).toHaveLength(2);
    expect(within(tables[0]).getByText("Text name (C1)")).toBeInTheDocument();
    expect(
      within(tables[0]).getByText("Display only (C2)"),
    ).toBeInTheDocument();
    expect(within(tables[0]).getByText("C3")).toBeInTheDocument();
    expect(
      await within(tables[0]).findByText("Read by id name"),
    ).toBeInTheDocument();
    expect(within(tables[1]).getByText("Dispensed drug")).toBeInTheDocument();
    expect(within(tables[1]).getByText("04/01/2024")).toBeInTheDocument();
  });
  it("shows the id of each row first, with a JSON button", async () => {
    serve({ Encounter: visits });
    renderRecord();
    openTab("Visits");
    const row = (await screen.findByText("Office visit")).closest("tr");
    const cells = within(row as HTMLElement).getAllByRole("cell");
    expect(cells[0]).toHaveTextContent(/^e1JSON$/);
    expect(screen.getAllByRole("columnheader")[0]).toHaveTextContent("ID");
    fireEvent.click(
      within(cells[0]).getByRole("button", {
        name: "View JSON of Encounter/e1",
      }),
    );
    expect(screen.getByText("viewer Encounter/e1")).toBeInTheDocument();
  });

  it("shows the type only for a row with no id", async () => {
    serve({
      Encounter: bundle([
        {
          resourceType: "Encounter",
          status: "finished",
          class: { code: "AMB" },
          type: [{ text: "No id visit" }],
        },
      ]),
    });
    renderRecord();
    openTab("Visits");
    const row = (await screen.findByText("No id visit")).closest("tr");
    expect(row).not.toHaveTextContent("undefined");
    fireEvent.click(
      within(row as HTMLElement).getByRole("button", {
        name: "View JSON of Encounter",
      }),
    );
    expect(screen.getByText(/^viewer Encounter/)).toBeInTheDocument();
  });

  it("shows the name and the reference text of a provider", async () => {
    serve({
      Encounter: bundle([
        {
          resourceType: "Encounter",
          id: "e1",
          status: "finished",
          class: { code: "AMB" },
          type: [{ text: "Office visit" }],
          serviceProvider: {
            reference: "Organization/provider-a",
            display: "Riverbend Family Medicine",
          },
        },
      ]),
    });
    renderRecord();
    openTab("Visits");
    const row = (await screen.findByText("Office visit")).closest("tr");
    expect(row).toHaveTextContent("Riverbend Family Medicine");
    expect(row).toHaveTextContent("Organization/provider-a");
  });

  it("shows a condition with the code, and a status from text or code", async () => {
    serve({
      Condition: bundle([
        {
          resourceType: "Condition",
          id: "k1",
          subject: { reference: "Patient/1" },
          code: {
            coding: [
              {
                code: "E11.9",
                display: "Type 2 diabetes mellitus without complications",
              },
            ],
          },
          clinicalStatus: { text: "Still active" },
          verificationStatus: { coding: [{ code: "entered-in-error" }] },
        },
        {
          resourceType: "Condition",
          id: "k2",
          subject: { reference: "Patient/1" },
          code: { coding: [{ code: "J45" }] },
        },
      ]),
    });
    renderRecord();
    openTab("Conditions");
    const first = (
      await screen.findByText(
        "Type 2 diabetes mellitus without complications (E11.9)",
      )
    ).closest("tr");
    expect(first).toHaveTextContent("Still active");
    expect(first).toHaveTextContent("entered-in-error");
    const second = screen.getByText("J45").closest("tr");
    expect(second).not.toHaveTextContent("J45 (J45)");
    expect(second).not.toHaveTextContent("undefined");
  });

  it("shows the Verification column after Status, from the code, else the text", async () => {
    serve({
      Condition: bundle([
        {
          resourceType: "Condition",
          id: "v1",
          subject: { reference: "Patient/1" },
          code: { text: "By code" },
          verificationStatus: {
            text: "ignored",
            coding: [{ code: "confirmed" }],
          },
        },
        {
          resourceType: "Condition",
          id: "v2",
          subject: { reference: "Patient/1" },
          code: { text: "By text" },
          verificationStatus: { text: "Provisional" },
        },
        {
          resourceType: "Condition",
          id: "v3",
          subject: { reference: "Patient/1" },
          code: { text: "None" },
        },
      ]),
    });
    renderRecord();
    openTab("Conditions");
    await screen.findByText("By code");
    const headers = screen
      .getAllByRole("columnheader")
      .map((header) => header.textContent);
    expect(headers.indexOf("Verification")).toBe(headers.indexOf("Status") + 1);
    const cell = (name: string) =>
      within(screen.getByText(name).closest("tr") as HTMLElement).getAllByRole(
        "cell",
      )[headers.indexOf("Verification")];
    expect(cell("By code")).toHaveTextContent(/^confirmed$/);
    expect(cell("By text")).toHaveTextContent(/^Provisional$/);
    expect(cell("None")).toBeEmptyDOMElement();
  });

  it("shows two rows that have no id", async () => {
    const noId = (type: string) => ({
      resourceType: "Encounter",
      status: "finished",
      class: { code: "AMB" },
      type: [{ text: type }],
    });
    serve({ Encounter: bundle([noId("First visit"), noId("Second visit")]) });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    renderRecord();
    openTab("Visits");
    await screen.findByText("Second visit");
    expect(screen.getByText("First visit")).toBeInTheDocument();
    const warned = errors.mock.calls.some((call) =>
      call.some((arg) => String(arg).includes("same key")),
    );
    errors.mockRestore();
    expect(warned).toBe(false);
  });
});
