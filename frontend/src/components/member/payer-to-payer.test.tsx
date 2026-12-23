import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { Consent, Coverage, Organization, Reference } from "fhir/r4";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatInstant } from "@/lib/clinical-formatters";
import { buildPayerToPayerConsent, localDateString } from "@/lib/member-record";
import { PayerToPayer } from "./payer-to-payer";

vi.mock("@/components/json-viewer-dialog", () => ({
  JsonViewerDialog: ({
    data,
  }: {
    data: { resourceType: string; id?: string };
  }) => <p>{`viewer ${data.resourceType}/${data.id}`}</p>,
}));

const fetchMock =
  vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

const NPI = "http://hl7.org/fhir/sid/us-npi";
const HREX =
  "http://hl7.org/fhir/us/davinci-hrex/StructureDefinition-hrex-consent.html";

const priorPayer: Organization = {
  resourceType: "Organization",
  id: "payer-b",
  name: "Northgate Mutual",
  identifier: [{ system: NPI, value: "1999900024" }],
};
const currentPayer: Organization = {
  resourceType: "Organization",
  id: "payer-a",
  name: "Harbor Health",
  identifier: [{ system: NPI, value: "1999900016" }],
};
const priorCoverage = {
  resourceType: "Coverage",
  id: "coverage-prior",
  meta: { lastUpdated: "2026-01-05T14:20:00Z" },
  status: "cancelled",
  beneficiary: { reference: "Patient/member-1" },
  subscriberId: "NM-553021",
  period: { start: "2023-01-01", end: "2025-12-31" },
  payor: [{ reference: "Organization/payer-b" }],
} as Coverage;

function record(): Consent {
  return {
    ...buildPayerToPayerConsent({
      memberId: "member-1",
      priorPayer,
      currentPayer,
      scope: "sensitive",
      end: "2099-12-31",
      now: new Date(2026, 0, 1),
      sourceId: "u",
    }),
    id: "consent-1",
  };
}

function bundle(resources: object[], total?: number) {
  return new Response(
    JSON.stringify({
      resourceType: "Bundle",
      type: "searchset",
      total,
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
  return bundle(found, found.length);
}

function writes() {
  return fetchMock.mock.calls.filter(
    ([, init]) => init?.method === "POST" || init?.method === "PUT",
  );
}

function serve({
  coverages = [priorCoverage],
  consents = [] as Consent[],
  writeStatus = 200,
  organizations = { "payer-b": priorPayer, "payer-a": currentPayer } as Record<
    string,
    Organization
  >,
  priorSearchStatus = 200,
  consentReadStatus = 200,
} = {}) {
  let stored = consents;
  fetchMock.mockImplementation((url, init) => {
    if (init?.method === "POST" || init?.method === "PUT") {
      if (writeStatus >= 400) {
        return Promise.resolve(new Response("{}", { status: writeStatus }));
      }
      const saved = {
        id: "new-1",
        ...JSON.parse(init.body as string),
      } as Consent;
      stored = [saved, ...stored.filter((entry) => entry.id !== saved.id)];
      return Promise.resolve(new Response(JSON.stringify(saved)));
    }
    const organization = url.match(/\/Organization\/([^/?]+)$/)?.[1];
    if (organization) {
      const found = organizations[organization];
      return Promise.resolve(
        found
          ? new Response(JSON.stringify(found))
          : new Response("{}", { status: 404 }),
      );
    }
    if (url.includes("/Coverage")) {
      return Promise.resolve(
        priorSearchStatus === 200
          ? bundle(coverages)
          : new Response("{}", {
              status: priorSearchStatus,
              statusText: "Server Error",
            }),
      );
    }
    if (consentReadStatus >= 400 && !searchParamsOf(url).has("category")) {
      return Promise.resolve(new Response("{}", { status: consentReadStatus }));
    }
    return Promise.resolve(consentResponse(url, stored));
  });
}

const planA = { reference: "Organization/payer-a" };

function renderSection(plan: Reference | null = planA) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <PayerToPayer memberId="member-1" plan={plan} />
      </QueryClientProvider>,
    ),
  };
}

const okCoverage = { ...priorCoverage, id: "coverage-ok" } as Coverage;

async function optInButtonOf(id: string) {
  const cell = (await screen.findByText(id)).closest("tr");
  if (!cell) throw new Error(`no row for ${id}`);
  return within(cell).getByRole("button", { name: "Opt in" });
}

function region() {
  return screen.getByRole("region", {
    name: "Payer-to-payer exchange (opt-in)",
  });
}

function tableWithColumn(header: string) {
  const table = within(region())
    .getAllByRole("table")
    .find((candidate) =>
      within(candidate).queryByRole("columnheader", { name: header }),
    );
  if (!table) throw new Error(`no table with column ${header}`);
  return table;
}

async function row() {
  await screen.findByText("coverage-prior");
  const table = tableWithColumn("Payer");
  return within(table).getAllByRole("row")[1];
}

async function openOptIn() {
  const button = await screen.findByRole("button", { name: "Opt in" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  return screen.findByRole("dialog");
}

describe("PayerToPayer", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the error of the complete Consent read in the section", async () => {
    serve({ consentReadStatus: 500 });
    renderSection();
    expect(await within(region()).findByRole("alert")).toHaveTextContent(
      "FHIR request failed: 500",
    );
    expect(screen.getByText("coverage-prior")).toBeInTheDocument();
  });

  it("shows the heading, the line and the empty message", async () => {
    serve({ coverages: [] });
    renderSection();
    expect(
      screen.getByRole("heading", {
        level: 3,
        name: "Payer-to-payer exchange (opt-in)",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Retrieval of data from another plan is off unless the patient opts in.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "The period of a plan is the time of coverage. The period of an opt-in is the time in which the health plan can retrieve the data.",
      ),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("No Coverage on record."),
    ).toBeInTheDocument();
  });

  it("asks for each Coverage of the patient, with no status filter", async () => {
    serve();
    renderSection();
    await row();
    const coverageUrls = fetchMock.mock.calls
      .map(([url]) => url)
      .filter((url) => url.includes("/Coverage"));
    expect(coverageUrls.length).toBeGreaterThan(0);
    for (const url of coverageUrls) {
      expect(searchParamsOf(url).get("patient")).toBe("member-1");
      expect(searchParamsOf(url).has("status:not")).toBe(false);
    }
  });

  describe("with two plans", () => {
    const coverageA = {
      ...priorCoverage,
      id: "coverage-a",
      status: "active",
      payor: [{ reference: "Organization/payer-a" }],
    } as Coverage;
    const coverageB = {
      ...priorCoverage,
      id: "coverage-b",
      status: "active",
    } as Coverage;
    const rowOf = async (id: string) =>
      (await screen.findByText(id)).closest("tr") as HTMLElement;

    it("shows the selected plan as such, with no consent and no button", async () => {
      serve({ coverages: [coverageA, coverageB] });
      renderSection();
      const cells = within(await rowOf("coverage-a")).getAllByRole("cell");
      expect(cells[3]).toHaveTextContent(/^active$/);
      expect(cells[6]).toHaveTextContent(/^selected health plan$/);
      expect(cells[7]).toBeEmptyDOMElement();
      expect(cells[8]).toBeEmptyDOMElement();
      expect(within(cells[8]).queryByRole("button")).toBeNull();
    });

    it("shows a concurrent plan as off, with an enabled Opt in", async () => {
      serve({ coverages: [coverageA, coverageB] });
      renderSection();
      const cells = within(await rowOf("coverage-b")).getAllByRole("cell");
      expect(cells[6]).toHaveTextContent(/^off$/);
      expect(
        await within(cells[8]).findByRole("button", { name: "Opt in" }),
      ).toBeEnabled();
    });

    it("does not turn a row on for an opt-in that has a third payer as recipient", async () => {
      const third: Organization = {
        resourceType: "Organization",
        id: "payer-c",
        name: "Third Plan",
        identifier: [{ system: NPI, value: "1999900032" }],
      };
      const toThird = {
        ...buildPayerToPayerConsent({
          memberId: "member-1",
          priorPayer,
          currentPayer: third,
          scope: "sensitive",
          end: "2099-12-31",
          now: new Date(2026, 0, 1),
          sourceId: "u",
        }),
        id: "consent-third",
      };
      serve({ coverages: [coverageA, coverageB], consents: [toThird] });
      renderSection();
      const cells = within(await rowOf("coverage-b")).getAllByRole("cell");
      await within(cells[8]).findByRole("button", { name: "Opt in" });
      expect(cells[6]).toHaveTextContent(/^off$/);
      expect(cells[7]).toBeEmptyDOMElement();
    });
  });

  it("shows the text for no plan and turns Opt in off", async () => {
    serve({ consents: [record()] });
    renderSection(null);
    expect(
      await within(region()).findByText("No health plan found for this member"),
    ).toBeInTheDocument();
    const button = await optInButtonOf("coverage-prior");
    expect(button).toBeDisabled();
    await waitFor(() => tableWithColumn("Choice"));
    const searches = fetchMock.mock.calls.filter(([requested]) =>
      searchParamsOf(requested).get("category"),
    );
    expect(searchParamsOf(searches[0][0]).has("actor")).toBe(false);
  });

  it("shows a row with no Consent, with the columns", async () => {
    serve();
    renderSection();
    await row();
    const table = tableWithColumn("Payer");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual([
      "ID",
      "Payer",
      "Member ID",
      "Status",
      "Period",
      "Last updated",
      "State",
      "Consent",
      "Action",
    ]);
    const cells = within(await row()).getAllByRole("cell");
    expect(cells[0]).toHaveTextContent(/^coverage-priorJSON$/);
    await waitFor(() => expect(cells[1]).toHaveTextContent("Northgate Mutual"));
    expect(cells[1]).toHaveTextContent("Organization/payer-b");
    expect(cells[2]).toHaveTextContent("NM-553021");
    expect(cells[3]).toHaveTextContent(/^cancelled$/);
    expect(cells[4]).toHaveTextContent("01/01/2023 to 12/31/2025");
    expect(cells[5]).toHaveTextContent(formatInstant("2026-01-05T14:20:00Z"));
    expect(cells[6]).toHaveTextContent(/^off$/);
    expect(cells[7]).toBeEmptyDOMElement();
    expect(
      await within(cells[8]).findByRole("button", { name: "Opt in" }),
    ).toBeEnabled();
  });

  it("opens the dialog with the start values, and sends nothing before the confirm", async () => {
    serve();
    renderSection();
    const dialog = await openOptIn();
    expect(
      within(dialog).getByText("Opt in to payer-to-payer exchange?"),
    ).toBeInTheDocument();
    await within(dialog).findByText(
      "The health plan will be permitted to retrieve the health data of the patient from Northgate Mutual.",
    );
    expect(
      within(dialog).getByRole("radio", { name: "All data (sensitive)" }),
    ).toBeChecked();
    expect(
      within(dialog).getByRole("radio", {
        name: "Non-sensitive data only (regular)",
      }),
    ).not.toBeChecked();
    const later = new Date();
    later.setFullYear(later.getFullYear() + 1);
    expect(within(dialog).getByLabelText("End date")).toHaveValue(
      localDateString(later),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(writes()).toHaveLength(0);
  });

  it("opts in with a POST that has the actors, the policy and the period, and no meta", async () => {
    serve();
    renderSection();
    const dialog = await openOptIn();
    fireEvent.click(
      within(dialog).getByRole("radio", {
        name: "Non-sensitive data only (regular)",
      }),
    );
    fireEvent.change(within(dialog).getByLabelText("End date"), {
      target: { value: "2099-06-30" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Opt in" }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    const [url, init] = writes()[0];
    expect(init?.method).toBe("POST");
    expect(url).toMatch(/\/Consent$/);
    const sent = JSON.parse(init?.body as string);
    expect(sent.meta).toBeUndefined();
    expect(sent.id).toBeUndefined();
    expect(sent.policy).toEqual([{ uri: `${HREX}#regular` }]);
    expect(sent.provision.type).toBe("permit");
    expect(sent.provision.period.end).toBe("2099-06-30");
    expect(sent.provision.period.start).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(
      sent.provision.actor.map(
        (actor: { role: { coding: { code: string }[] } }) =>
          actor.role.coding[0].code,
      ),
    ).toEqual(["performer", "IRCP"]);
    expect(sent.provision.actor[0].reference).toEqual({
      reference: "Organization/payer-b",
      identifier: { system: NPI, value: "1999900024" },
      display: "Northgate Mutual",
    });
    expect(sent.provision.actor[1].reference).toEqual({
      reference: "Organization/payer-a",
      identifier: { system: NPI, value: "1999900016" },
      display: "Harbor Health",
    });
    expect(sent.sourceReference.identifier.value).toMatch(/^urn:uuid:/);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("shows the state, the scope and the Consent id after an opt-in, with the button End opt-in", async () => {
    serve();
    renderSection();
    const dialog = await openOptIn();
    fireEvent.change(within(dialog).getByLabelText("End date"), {
      target: { value: "2099-06-30" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Opt in" }));
    const cells = within(await row()).getAllByRole("cell");
    await waitFor(() =>
      expect(cells[6]).toHaveTextContent(
        "on until 06/30/2099, all data (sensitive)",
      ),
    );
    expect(cells[7]).toHaveTextContent(/^new-1JSON$/);
    expect(
      within(cells[8]).getByRole("button", { name: "End opt-in" }),
    ).toBeInTheDocument();
  });

  it("opts in with a POST, not a PUT, when an ended record is in the list", async () => {
    const ended = record();
    if (ended.provision?.period) ended.provision.period.end = "2026-02-01";
    serve({ consents: [ended] });
    renderSection();
    const cells = within(await row()).getAllByRole("cell");
    const dialog = await openOptIn();
    expect(cells[6]).toHaveTextContent(/^off$/);
    expect(cells[7]).toBeEmptyDOMElement();
    fireEvent.click(within(dialog).getByRole("button", { name: "Opt in" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    const [url, init] = writes()[0];
    expect(init?.method).toBe("POST");
    expect(url).toMatch(/\/Consent$/);
    const sent = JSON.parse(init?.body as string);
    expect(sent.id).toBeUndefined();
    expect(sent.sourceReference.identifier.value).not.toBe(
      ended.sourceReference?.identifier?.value,
    );
    await waitFor(() => expect(cells[7]).toHaveTextContent("new-1"));
  });

  it("ends an opt-in with a PUT that keeps permit and the start, after a confirm", async () => {
    serve({ consents: [record()] });
    renderSection();
    const cells = within(await row()).getAllByRole("cell");
    const end = await within(cells[8]).findByRole("button", {
      name: "End opt-in",
    });
    expect(cells[6]).toHaveTextContent("on until 12/31/2099");
    fireEvent.click(end);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("End the opt-in?")).toBeInTheDocument();
    await within(dialog).findByText(
      "The health plan will no longer be permitted to retrieve the health data of the patient from Northgate Mutual.",
    );
    expect(writes()).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "End opt-in" }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    const [url, init] = writes()[0];
    expect(init?.method).toBe("PUT");
    expect(url).toMatch(/\/Consent\/consent-1$/);
    const sent = JSON.parse(init?.body as string);
    expect(sent.provision.type).toBe("permit");
    expect(sent.provision.period.start).toBe(record().provision?.period?.start);
    expect(
      Math.abs(Date.parse(sent.provision.period.end) - Date.now()),
    ).toBeLessThan(10000);
    await waitFor(() => expect(cells[6]).toHaveTextContent(/^off$/));
    expect(cells[7]).toBeEmptyDOMElement();
    expect(
      within(cells[8]).getByRole("button", { name: "Opt in" }),
    ).toBeInTheDocument();
  });

  it("shows off for a permit record with an end date in the past", async () => {
    const expired = record();
    if (expired.provision?.period) expired.provision.period.end = "2020-01-01";
    serve({ consents: [expired] });
    renderSection();
    const cells = within(await row()).getAllByRole("cell");
    await openOptIn();
    expect(cells[6]).toHaveTextContent(/^off$/);
    expect(cells[7]).toBeEmptyDOMElement();
  });

  it("shows the row and turns Opt in off for a Coverage with no payor, with no crash", async () => {
    serve({
      coverages: [
        { ...priorCoverage, payor: undefined } as unknown as Coverage,
        okCoverage,
      ],
    });
    renderSection();
    const ok = await optInButtonOf("coverage-ok");
    await waitFor(() => expect(ok).toBeEnabled());
    const cells = within(
      (await screen.findByText("coverage-prior")).closest("tr") as HTMLElement,
    ).getAllByRole("cell");
    expect(cells[1]).toBeEmptyDOMElement();
    expect(
      within(cells[8]).getByRole("button", { name: "Opt in" }),
    ).toBeDisabled();
  });

  it("uses the Organization payor when it is not the first payor", async () => {
    serve({
      coverages: [
        {
          ...priorCoverage,
          payor: [
            { reference: "Patient/member-1" },
            { reference: "Organization/payer-b" },
          ],
        } as Coverage,
        okCoverage,
      ],
    });
    renderSection();
    const ok = await optInButtonOf("coverage-ok");
    await waitFor(() => expect(ok).toBeEnabled());
    const cells = within(
      (await screen.findByText("coverage-prior")).closest("tr") as HTMLElement,
    ).getAllByRole("cell");
    await waitFor(() => expect(cells[1]).toHaveTextContent("Northgate Mutual"));
    expect(await optInButtonOf("coverage-prior")).toBeEnabled();
  });

  it("turns Opt in off when the payor is not a relative Organization reference", async () => {
    serve({
      coverages: [
        {
          ...priorCoverage,
          payor: [{ reference: "https://other.example/Organization/x" }],
        } as Coverage,
        okCoverage,
      ],
    });
    renderSection();
    const ok = await optInButtonOf("coverage-ok");
    await waitFor(() => expect(ok).toBeEnabled());
    expect(await optInButtonOf("coverage-prior")).toBeDisabled();
  });

  it("turns Opt in off when the Organization of the current payer cannot be read", async () => {
    serve({ organizations: { "payer-b": priorPayer } });
    const { queryClient } = renderSection();
    const button = await optInButtonOf("coverage-prior");
    const status = (path: string) =>
      queryClient
        .getQueryCache()
        .findAll({ queryKey: ["fhir", "member", "Organization"] })
        .find((query) => query.queryKey.includes(path))?.state.status;
    await waitFor(() => {
      expect(status("Organization/payer-a")).toBe("error");
      expect(status("Organization/payer-b")).toBe("success");
      expect(
        queryClient
          .getQueryCache()
          .findAll({ queryKey: ["fhir", "member", "Consent"] })
          .every((query) => query.state.status === "success"),
      ).toBe(true);
    });
    expect(button).toBeDisabled();
  });

  it("turns the confirm button off for an empty end date or one before the current date", async () => {
    serve();
    renderSection();
    const dialog = await openOptIn();
    const confirm = within(dialog).getByRole("button", { name: "Opt in" });
    const input = within(dialog).getByLabelText("End date");
    expect(confirm).toBeEnabled();
    expect(input).toHaveAttribute("min", localDateString(new Date()));

    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    fireEvent.change(input, { target: { value: localDateString(yesterday) } });
    expect(confirm).toBeDisabled();

    fireEvent.change(input, { target: { value: "" } });
    expect(confirm).toBeDisabled();

    fireEvent.change(input, { target: { value: "30000-01-01" } });
    expect(confirm).toBeDisabled();

    fireEvent.change(input, { target: { value: localDateString(new Date()) } });
    expect(confirm).toBeEnabled();
    expect(writes()).toHaveLength(0);
  });

  it("shows the error of a failed save below the table", async () => {
    serve({ writeStatus: 403 });
    renderSection();
    const dialog = await openOptIn();
    fireEvent.click(within(dialog).getByRole("button", { name: "Opt in" }));
    expect(
      await screen.findByText(/FHIR request failed: 403/),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "Opt in" })).toBeEnabled();
  });

  it("shows the error text when the search for plans fails", async () => {
    serve({ priorSearchStatus: 500 });
    renderSection();
    expect(
      await screen.findByText(/FHIR request failed: 500/),
    ).toBeInTheDocument();
    expect(
      within(region()).queryByRole("columnheader", { name: "Payer" }),
    ).toBeNull();
  });

  it("shows the empty message when there is no payer-to-payer Consent", async () => {
    serve();
    renderSection();
    expect(
      await screen.findByRole("heading", {
        level: 4,
        name: "Opt-in records (Consent)",
      }),
    ).toBeInTheDocument();
    expect(await screen.findByText("No opt-in on record.")).toBeInTheDocument();
  });

  it("shows the opt-in record below its heading", async () => {
    serve({ consents: [record()] });
    renderSection();
    await row();
    const table = await waitFor(() => tableWithColumn("Choice"));
    expect(within(table).getByText("consent-1")).toBeInTheDocument();
    expect(within(table).getByText("permit")).toBeInTheDocument();
  });

  it("searches the opt-in records by category", async () => {
    serve({ consents: [record()] });
    renderSection();
    await waitFor(() => tableWithColumn("Choice"));
    const [[url, init]] = fetchMock.mock.calls.filter(([requested]) =>
      searchParamsOf(requested).get("category"),
    );
    const params = searchParamsOf(url);
    expect(params.get("patient")).toBe("member-1");
    expect(params.get("category")).toBe(
      "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/pdex-consent-api-purpose|payer-to-payer",
    );
    expect(params.get("_sort")).toBe("-_lastUpdated");
    expect(params.get("actor")).toBe("Organization/payer-a");
    expect(new Headers(init?.headers).get("Cache-Control")).toBe("no-cache");
  });

  it("shows the performer actor in the Prior payer column of the opt-in table", async () => {
    serve({ consents: [record()] });
    renderSection();
    const table = await waitFor(() => tableWithColumn("Choice"));
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual([
      "ID",
      "Prior payer",
      "Period",
      "Last updated",
      "Status",
      "Category",
      "Choice",
    ]);
    const priorCell = () =>
      within(within(table).getAllByRole("row")[1]).getAllByRole("cell")[1];
    await waitFor(() =>
      expect(priorCell()).toHaveTextContent("Northgate Mutual"),
    );
    expect(priorCell()).toHaveTextContent("Organization/payer-b");
  });

  it("shows the opt-in record when the search for prior plans fails", async () => {
    serve({ priorSearchStatus: 500, consents: [record()] });
    renderSection();
    expect(
      await screen.findByText(/FHIR request failed: 500/),
    ).toBeInTheDocument();
    const table = await waitFor(() => tableWithColumn("Choice"));
    expect(within(table).getByText("consent-1")).toBeInTheDocument();
  });
});
