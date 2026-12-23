import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildMemberBlock,
  type MemberBlock,
  type MemberFields,
} from "@/lib/provider-match";
import { MemberBlockEditor } from "./member-block";

let mockedEdit: Record<string, unknown> = {};
// Takes the place of the edited block when set
let rawEdit: unknown;
let saveAnswer: unknown;

vi.mock("@/components/json-editor-dialog", () => ({
  JsonEditorDialog: ({
    data,
    onSave,
  }: {
    data: MemberBlock;
    onSave: (data: unknown) => unknown;
  }) => (
    <button
      type="button"
      onClick={() => {
        saveAnswer = onSave(
          rawEdit ?? {
            ...data,
            patient: {
              ...data.patient,
              name: [{ family: "Changed" }],
              ...mockedEdit,
            },
          },
        );
      }}
    >
      save edit
    </button>
  ),
}));

const server = `${window.location.origin}/fhir`;
const fields: MemberFields = {
  family: "Marquez",
  given: "Elena",
  gender: "female",
  birthDate: "1979-03-14",
  providerPatientId: "PAT-001",
  memberId: "LHP-204817",
  payor: { display: "Lakeshore Health Plan" },
  practitionerNpi: "1999900032",
  organizationNpi: "1999900024",
  attestedOn: "2026-12-01",
};
const fetchMock = vi.fn();
let latest: MemberBlock | undefined;
let changes: MemberBlock[] = [];

let start: MemberFields = fields;

function Harness() {
  const [block, setBlock] = useState(() => buildMemberBlock(start));
  latest = block;
  return (
    <MemberBlockEditor
      index={1}
      block={block}
      onChange={(next) => {
        changes.push(next);
        setBlock(next);
      }}
    />
  );
}

function renderEditor() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>,
  );
  return queryClient;
}

function bundle(resources: object[], total = resources.length) {
  return new Response(
    JSON.stringify({
      resourceType: "Bundle",
      type: "searchset",
      total,
      entry: resources.map((resource) => ({ resource })),
    }),
  );
}

const okafor = {
  resourceType: "Patient",
  id: "member-7",
  name: [{ family: "Okafor", given: ["Tomas"] }],
  gender: "male",
  birthDate: "1964-09-02",
};

function browseCoverage(id: string, extra: object = {}) {
  return {
    resourceType: "Coverage",
    id,
    status: "active",
    subscriberId: `S-${id}`,
    beneficiary: { reference: "Patient/member-7" },
    payor: [{ reference: "Organization/payer-1" }],
    ...extra,
  };
}

function answerBrowse(resources: object[], total?: number) {
  fetchMock.mockImplementation(async (url: string) => {
    const { pathname } = new URL(url, window.location.origin);
    if (pathname.endsWith("/Coverage")) return bundle(resources, total);
    if (pathname.endsWith("/Patient")) return bundle([okafor]);
    return new Response(
      JSON.stringify({
        resourceType: "Organization",
        id: "payer-1",
        name: "Lakeshore Health Plan",
        identifier: [
          { system: "http://hl7.org/fhir/sid/us-npi", value: "1999900016" },
        ],
      }),
    );
  });
}

function clickBrowse() {
  fireEvent.click(screen.getByRole("button", { name: "List all Coverages" }));
}

describe("MemberBlockEditor", () => {
  beforeEach(() => {
    mockedEdit = {};
    rawEdit = undefined;
    changes = [];
    localStorage.clear();
    localStorage.setItem("fhir-server-url", server);
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("takes a space in Given name key by key", () => {
    renderEditor();
    const input = screen.getByLabelText("Given name");
    fireEvent.change(input, { target: { value: "" } });
    let typed = "";
    for (const key of "Mary Ann") {
      typed += key;
      fireEvent.change(input, { target: { value: typed } });
      expect(input).toHaveValue(typed);
    }
    expect(latest?.patient.name?.[0].given).toEqual(["Mary", "Ann"]);
  });

  it("sets and removes the gender from the select", () => {
    Element.prototype.scrollIntoView = vi.fn();
    renderEditor();
    expect(screen.getByLabelText("Gender")).toHaveTextContent("female");
    fireEvent.keyDown(screen.getByLabelText("Gender"), { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("option", { name: "unknown" }), {
      key: "Enter",
    });
    expect(latest?.patient.gender).toBe("unknown");
    fireEvent.keyDown(screen.getByLabelText("Gender"), { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("option", { name: "(none)" }), {
      key: "Enter",
    });
    expect(latest?.patient).not.toHaveProperty("gender");
  });

  it("shows a gender outside the four codes", () => {
    Element.prototype.scrollIntoView = vi.fn();
    renderEditor();
    fireEvent.click(
      screen.getByRole("button", { name: "Edit JSON of member 1" }),
    );
    mockedEdit = { gender: "x-custom" };
    fireEvent.click(screen.getByRole("button", { name: "save edit" }));
    expect(screen.getByLabelText("Gender")).toHaveTextContent("x-custom");
  });

  it("shows a partial date as text and a full date as a date input", () => {
    renderEditor();
    expect(screen.getByLabelText("Birth date")).toHaveAttribute("type", "date");
    fireEvent.click(
      screen.getByRole("button", { name: "Edit JSON of member 1" }),
    );
    mockedEdit = { birthDate: "1979-03" };
    fireEvent.click(screen.getByRole("button", { name: "save edit" }));
    const input = screen.getByLabelText("Birth date");
    expect(input).toHaveAttribute("type", "text");
    expect(input).toHaveValue("1979-03");
  });

  it("refuses JSON that is not a member block", () => {
    renderEditor();
    fireEvent.click(
      screen.getByRole("button", { name: "Edit JSON of member 1" }),
    );
    rawEdit = { patient: {} };
    fireEvent.click(screen.getByRole("button", { name: "save edit" }));

    expect(saveAnswer).toBe(false);
    expect(changes).toEqual([]);
  });

  it("fills the block from a Patient and a Coverage of the server", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const { pathname } = new URL(url, window.location.origin);
      if (pathname.endsWith("/Patient")) {
        return bundle([
          {
            resourceType: "Patient",
            id: "member-7",
            meta: { versionId: "1" },
            name: [{ family: "Okafor", given: ["Tomas"] }],
            gender: "male",
            birthDate: "1964-09-02",
          },
        ]);
      }
      if (pathname.endsWith("/Coverage")) {
        return bundle([
          {
            resourceType: "Coverage",
            id: "cov-a",
            status: "active",
            subscriberId: "A-1",
            beneficiary: { reference: "Patient/member-7" },
            payor: [{ reference: "Organization/payer-1" }],
          },
          {
            resourceType: "Coverage",
            id: "cov-b",
            status: "active",
            subscriberId: "B-2",
            beneficiary: { reference: "Patient/member-7" },
            payor: [{ reference: "Organization/payer-1" }],
          },
        ]);
      }
      return new Response(
        JSON.stringify({
          resourceType: "Organization",
          id: "payer-1",
          name: "Lakeshore Health Plan",
          identifier: [
            { system: "http://hl7.org/fhir/sid/us-npi", value: "1999900016" },
          ],
        }),
      );
    });
    renderEditor();

    fireEvent.change(screen.getByLabelText("Patient name or id"), {
      target: { value: "Okafor" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search by name" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Choose Patient/member-7" }),
    );
    const row = (await screen.findByText("cov-b")).closest("li");
    fireEvent.click(
      within(row as HTMLElement).getByRole("button", {
        name: "Use Coverage/cov-b",
      }),
    );

    expect(await screen.findByDisplayValue("B-2")).toBeInTheDocument();
    expect(screen.getByLabelText("Family name")).toHaveValue("Okafor");
    expect(screen.getByLabelText("Provider patient ID")).toHaveValue(
      "member-7",
    );
    expect(screen.getByLabelText("Payor identifier value")).toHaveValue(
      "1999900016",
    );
    expect(screen.getByLabelText("Practitioner NPI")).toHaveValue("1999900032");
    expect(JSON.stringify(latest)).not.toContain("versionId");
    const patientSearch = new URL(
      fetchMock.mock.calls[0][0],
      window.location.origin,
    );
    expect(patientSearch.searchParams.get("name")).toBe("Okafor");
    expect(patientSearch.searchParams.get("_sort")).toBe("family,given");
  });

  it("shows the error of the Coverage read of the chosen Patient, with no toast", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      new URL(url, window.location.origin).pathname.endsWith("/Patient")
        ? bundle([okafor])
        : new Response("{}", { status: 500 }),
    );
    const queryClient = renderEditor();
    fireEvent.change(screen.getByLabelText("Patient name or id"), {
      target: { value: "Okafor" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search by name" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Choose Patient/member-7" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "FHIR request failed: 500",
    );
    const [read] = queryClient
      .getQueryCache()
      .findAll({ queryKey: ["fhir", "member", "Coverage"] });
    expect(read.meta).toEqual({ handledErrors: "all" });
  });

  it("renders a block with a given name string and an identifier object", () => {
    const block = {
      patient: { name: [{ given: "Elena" }], identifier: {} },
      coverage: {},
      consent: {},
    } as unknown as MemberBlock;
    expect(() =>
      render(
        <QueryClientProvider client={new QueryClient()}>
          <MemberBlockEditor index={1} block={block} onChange={vi.fn()} />
        </QueryClientProvider>,
      ),
    ).not.toThrow();
    expect(screen.getByLabelText("Given name")).toHaveValue("");
  });

  describe("Browse", () => {
    it("shows and hides the list with each click", async () => {
      answerBrowse([browseCoverage("cov-a"), okafor]);
      renderEditor();
      const button = screen.getByRole("button", { name: "List all Coverages" });
      clickBrowse();
      await screen.findByText("cov-a");
      expect(button).toHaveAttribute("aria-expanded", "true");
      clickBrowse();
      expect(screen.queryByText("cov-a")).not.toBeInTheDocument();
      expect(button).toHaveAttribute("aria-expanded", "false");
      clickBrowse();
      await screen.findByText("cov-a");
      expect(button).toHaveAttribute("aria-expanded", "true");
    });

    it("lists each Coverage with its Patient, and fills the block with Use", async () => {
      answerBrowse([browseCoverage("cov-b"), okafor], 1);
      renderEditor();
      clickBrowse();
      const use = await screen.findByRole("button", {
        name: "Use Coverage/cov-b",
      });
      const url = new URL(fetchMock.mock.calls[0][0], window.location.origin);
      expect(url.pathname).toMatch(/\/Coverage$/);
      expect(url.searchParams.get("_include")).toBe("Coverage:beneficiary");
      expect(
        screen.getAllByRole("cell").map((cell) => cell.textContent),
      ).toEqual([
        "Use",
        "member-7",
        "Tomas Okafor",
        "1964-09-02",
        "cov-b",
        "S-cov-b",
        "Organization/payer-1",
      ]);
      expect(screen.queryByText(/Coverage resources/)).not.toBeInTheDocument();

      fireEvent.click(use);
      expect(await screen.findByDisplayValue("S-cov-b")).toBeInTheDocument();
      expect(screen.getByLabelText("Family name")).toHaveValue("Okafor");
      expect(screen.getByLabelText("Provider patient ID")).toHaveValue(
        "member-7",
      );
      expect(screen.getByLabelText("Payor identifier value")).toHaveValue(
        "1999900016",
      );
      expect(screen.getByLabelText("Practitioner NPI")).toHaveValue(
        "1999900032",
      );
    });

    it("shows the display of a payor with no reference, not its identifier", async () => {
      answerBrowse([
        browseCoverage("cov-a", {
          payor: [
            { identifier: { value: "1999900016" }, display: "Old Health Plan" },
          ],
        }),
        okafor,
      ]);
      renderEditor();
      clickBrowse();
      expect(await screen.findByText("Old Health Plan")).toBeInTheDocument();
    });

    it("shows the beneficiary reference and no Use for a missing Patient", async () => {
      answerBrowse([
        browseCoverage("cov-a"),
        browseCoverage("cov-b", { beneficiary: undefined }),
      ]);
      renderEditor();
      clickBrowse();
      const row = (await screen.findByText("cov-a")).closest("tr");
      expect(
        within(row as HTMLElement).getByText("Patient/member-7"),
      ).toBeInTheDocument();
      expect(screen.getByText("cov-b")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /^Use Coverage/ }),
      ).toBeNull();
    });

    it("pairs an absolute beneficiary reference with its Patient", async () => {
      answerBrowse([
        browseCoverage("cov-a", {
          beneficiary: {
            reference: "https://other.example/fhir/Patient/member-7",
          },
        }),
        okafor,
      ]);
      renderEditor();
      clickBrowse();
      expect(
        await screen.findByRole("button", { name: "Use Coverage/cov-a" }),
      ).toBeInTheDocument();
    });

    it("tells when the answer holds fewer Coverage resources than the total", async () => {
      answerBrowse(
        [browseCoverage("cov-a"), browseCoverage("cov-b"), okafor],
        9,
      );
      renderEditor();
      clickBrowse();
      expect(
        await screen.findByText("This shows 2 of 9 Coverage resources."),
      ).toBeInTheDocument();
    });

    it("shows a failed read", async () => {
      fetchMock.mockResolvedValue(new Response("{}", { status: 500 }));
      renderEditor();
      clickBrowse();
      expect(await screen.findByRole("alert")).toBeInTheDocument();
    });

    it("replaces the Browse list with a search, and the search with Browse", async () => {
      answerBrowse([browseCoverage("cov-a"), okafor]);
      renderEditor();
      clickBrowse();
      await screen.findByText("cov-a");
      fireEvent.change(screen.getByLabelText("Patient name or id"), {
        target: { value: "Okafor" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Search by name" }));
      fireEvent.click(
        await screen.findByRole("button", { name: "Choose Patient/member-7" }),
      );
      expect(
        await screen.findByRole("button", { name: "Use Coverage/cov-a" }),
      ).toBeInTheDocument();

      clickBrowse();
      expect(await screen.findByText("Tomas Okafor")).toBeInTheDocument();
      expect(
        screen.getAllByRole("button", { name: "Use Coverage/cov-a" }),
      ).toHaveLength(1);
      expect(
        screen.queryByRole("button", { name: "Choose Patient/member-7" }),
      ).not.toBeInTheDocument();
    });
  });

  describe("with a slow read of the payor Organization", () => {
    let answerOrganization: () => void;

    beforeEach(() => {
      const held = new Promise<void>((resolve) => {
        answerOrganization = resolve;
      });
      fetchMock.mockImplementation(async (url: string) => {
        const { pathname } = new URL(url, window.location.origin);
        if (pathname.endsWith("/Patient")) {
          return bundle([
            {
              resourceType: "Patient",
              id: "member-7",
              name: [{ family: "Okafor", given: ["Tomas"] }],
            },
            { resourceType: "Patient", id: "member-8" },
          ]);
        }
        if (pathname.endsWith("/Coverage")) {
          return bundle([
            {
              resourceType: "Coverage",
              id: "cov-a",
              status: "active",
              subscriberId: "A-1",
              beneficiary: { reference: "Patient/member-7" },
              payor: [{ reference: "Organization/payer-a" }],
            },
            {
              resourceType: "Coverage",
              id: "cov-b",
              status: "active",
              subscriberId: "B-2",
              beneficiary: { reference: "Patient/member-7" },
            },
          ]);
        }
        await held;
        return new Response(
          JSON.stringify({
            resourceType: "Organization",
            id: "payer-a",
            name: "Plan A",
            identifier: [{ system: "urn:a", value: "A-ORG" }],
          }),
        );
      });
    });

    async function chooseMember() {
      renderEditor();
      fireEvent.change(screen.getByLabelText("Patient name or id"), {
        target: { value: "Okafor" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Search by name" }));
      fireEvent.click(
        await screen.findByRole("button", { name: "Choose Patient/member-7" }),
      );
    }

    async function settle() {
      await act(async () => {
        answerOrganization();
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }

    /** Starts a Use whose Organization read has no answer yet. */
    async function startUse() {
      await chooseMember();
      fireEvent.click(
        await screen.findByRole("button", { name: "Use Coverage/cov-a" }),
      );
      await vi.waitFor(() =>
        expect(fetchMock.mock.calls.map(([url]) => url)).toContainEqual(
          expect.stringContaining("Organization/payer-a"),
        ),
      );
    }

    it("ignores a read that answers after a newer Use", async () => {
      await startUse();
      fireEvent.click(
        screen.getByRole("button", { name: "Use Coverage/cov-b" }),
      );
      expect(latest?.coverage.subscriberId).toBe("B-2");

      await settle();

      expect(latest?.coverage.subscriberId).toBe("B-2");
      expect(changes).toHaveLength(1);
    });

    it.each([
      "Choose Patient/member-8",
      "Search by name",
      "List all Coverages",
    ])("ignores a read that answers after a click on %s", async (name) => {
      await startUse();
      fireEvent.click(screen.getByRole("button", { name }));

      await settle();

      expect(changes).toHaveLength(0);
    });
  });

  it("shows a failed read and keeps the block usable", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 500 }));
    renderEditor();

    fireEvent.change(screen.getByLabelText("Patient name or id"), {
      target: { value: "x1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search by id" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Member ID"), {
      target: { value: "M-9" },
    });
    expect(latest?.coverage.subscriberId).toBe("M-9");
    const search = new URL(fetchMock.mock.calls[0][0], window.location.origin);
    expect(search.searchParams.get("_id")).toBe("x1");
  });
});

describe("MemberBlockEditor warnings", () => {
  beforeEach(() => {
    start = fields;
  });

  afterEach(() => {
    start = fields;
  });

  it("shows the sentence under a field, ties it to the input, and removes it when the field is filled", () => {
    start = { ...fields, birthDate: "" };
    renderEditor();

    const warning = screen.getByText(/^Patient.birthDate is missing/);
    const input = screen.getByLabelText("Birth date");
    expect(input.getAttribute("aria-describedby")).toContain(warning.id);
    expect(input).not.toHaveAttribute("aria-invalid");

    fireEvent.change(input, { target: { value: "1979-03-14" } });
    expect(screen.queryByText(/Patient.birthDate is missing/)).toBeNull();
  });

  it("ties the sentence of each missing element to its fields", () => {
    start = {
      ...fields,
      family: "",
      given: "",
      gender: "",
      memberId: "",
      payor: {},
      practitionerNpi: "",
      attestedOn: "",
    };
    renderEditor();

    for (const [label, path] of [
      ["Family name", "Patient.name"],
      ["Given name", "Patient.name"],
      ["Gender", "Patient.gender"],
      ["Member ID", "Coverage.subscriberId"],
      ["Payor identifier system", "Coverage.payor"],
      ["Payor identifier value", "Coverage.payor"],
      ["Payor display", "Coverage.payor"],
      ["Practitioner NPI", "Consent.performer"],
      ["Attested on", "Consent.dateTime"],
    ]) {
      expect(screen.getByLabelText(label)).toHaveAccessibleDescription(
        expect.stringContaining(`${path} is missing.`),
      );
    }
  });
});
