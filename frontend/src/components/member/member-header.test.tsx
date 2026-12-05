import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Coverage, Patient, Reference } from "fhir/r4";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemberHeader } from "./member-header";

vi.mock("@/components/json-viewer-dialog", () => ({
  JsonViewerDialog: ({
    data,
  }: {
    data: { resourceType: string; id?: string };
  }) => <p>{`viewer ${data.resourceType}/${data.id}`}</p>,
}));

const fetchMock = vi.fn<(url: string) => Promise<Response>>();

const planA: Reference = { reference: "Organization/a", display: "Plan A" };
const planB: Reference = { reference: "Organization/b", display: "Plan B" };

function renderHeader(
  patient: Patient,
  props: Partial<ComponentProps<typeof MemberHeader>> = {},
) {
  fetchMock.mockResolvedValue(new Response(JSON.stringify(patient)));
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemberHeader
        memberId="1"
        coverages={[]}
        plans={[]}
        plan={null}
        onPlanChange={vi.fn()}
        {...props}
      />
    </QueryClientProvider>,
  );
}

describe("MemberHeader", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the given names, then the family name", async () => {
    renderHeader({
      resourceType: "Patient",
      name: [{ family: "Marquez", given: ["Elena", "Rose"] }],
    });
    expect(
      await screen.findByRole("heading", { name: "Elena Rose Marquez" }),
    ).toBeInTheDocument();
  });

  it("shows the text of the name when it has text", async () => {
    renderHeader({
      resourceType: "Patient",
      name: [{ text: "Ms. Elena Marquez", family: "Marquez", given: ["E"] }],
    });
    expect(
      await screen.findByRole("heading", { name: "Ms. Elena Marquez" }),
    ).toBeInTheDocument();
  });

  it("shows the id of the Patient after the member id, with a JSON button", async () => {
    renderHeader({
      resourceType: "Patient",
      id: "pt-1",
      identifier: [{ type: { coding: [{ code: "MB" }] }, value: "M-100" }],
      name: [{ family: "Marquez", given: ["Elena"] }],
    });
    const memberId = await screen.findByText("M-100");
    const ref = screen.getByText("Patient/pt-1");
    expect(
      memberId.compareDocumentPosition(ref) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "View JSON of Patient/pt-1" }),
    );
    expect(screen.getByText("viewer Patient/pt-1")).toBeInTheDocument();
  });

  it("shows the type only for a Patient with no id", async () => {
    const { container } = renderHeader({
      resourceType: "Patient",
      name: [{ family: "Marquez" }],
    });
    await screen.findByRole("heading", { name: "Marquez" });
    expect(screen.getByText("Patient")).toBeInTheDocument();
    expect(container).not.toHaveTextContent("undefined");
  });

  describe("health plan", () => {
    const patient: Patient = {
      resourceType: "Patient",
      identifier: [{ value: "P-1" }],
      name: [{ family: "Marquez" }],
    };
    const coverage = (reference: string, subscriberId: string): Coverage => ({
      resourceType: "Coverage",
      status: "active",
      subscriberId,
      beneficiary: { reference: "Patient/1" },
      payor: [{ reference }],
    });

    beforeEach(() => {
      // jsdom has no scrollIntoView, which the open select calls
      Element.prototype.scrollIntoView = vi.fn();
    });

    it("shows the selected plan and lists both plans", async () => {
      renderHeader(patient, { plans: [planA, planB], plan: planB });
      const select = await screen.findByRole("combobox", {
        name: "Health plan",
      });
      expect(select).toHaveTextContent("Plan B");
      fireEvent.keyDown(select, { key: "Enter" });
      expect(screen.getAllByRole("option")).toHaveLength(2);
    });

    it("calls onPlanChange with the reference of the chosen plan", async () => {
      const onPlanChange = vi.fn();
      renderHeader(patient, {
        plans: [planA, planB],
        plan: planA,
        onPlanChange,
      });
      fireEvent.keyDown(
        await screen.findByRole("combobox", { name: "Health plan" }),
        { key: "Enter" },
      );
      fireEvent.click(screen.getByRole("option", { name: /Plan B/ }));
      expect(onPlanChange).toHaveBeenCalledWith("Organization/b");
    });

    it("says that no plan is on record, with no control", async () => {
      renderHeader(patient);
      expect(
        await screen.findByText("Health plan: none on record"),
      ).toBeInTheDocument();
      expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    });

    it("takes the member id from the Coverage of the selected plan", async () => {
      renderHeader(patient, {
        plans: [planA, planB],
        plan: planB,
        coverages: [
          coverage("Organization/a", "A-100"),
          coverage("Organization/b", "B-200"),
        ],
      });
      expect(await screen.findByText("B-200")).toBeInTheDocument();
      expect(screen.queryByText("P-1")).not.toBeInTheDocument();
    });

    it("falls back to the identifier of the Patient", async () => {
      renderHeader(patient, { plans: [planA], plan: planA });
      expect(await screen.findByText("P-1")).toBeInTheDocument();
    });
  });
});
