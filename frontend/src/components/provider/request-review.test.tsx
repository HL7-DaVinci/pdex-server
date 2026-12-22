import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  buildMatchRequest,
  buildMemberBlock,
  type MemberBlock,
  type MemberFields,
} from "@/lib/provider-match";
import { RequestReview } from "./request-review";

vi.mock("@/components/code-view", () => ({ CodeView: () => null }));

describe("RequestReview", () => {
  it("renders a block with an odd payor identifier", () => {
    const block = {
      patient: {},
      coverage: { payor: [{ identifier: { value: {} } }] },
      consent: {},
    } as unknown as MemberBlock;
    expect(() =>
      render(
        <RequestReview
          blocks={[block]}
          request={buildMatchRequest([block])}
          sending={false}
          error={null}
          onBack={vi.fn()}
          onSend={vi.fn()}
        />,
      ),
    ).not.toThrow();
  });

  const complete: MemberFields = {
    family: "Okafor",
    given: "Tomas",
    birthDate: "1980-01-01",
    gender: "male",
    providerPatientId: "",
    memberId: "M-1",
    payor: { display: "Payer" },
    practitionerNpi: "1234567893",
    organizationNpi: "",
    attestedOn: "2026-12-01",
  };

  function renderReview(blocks: MemberBlock[]) {
    const onSend = vi.fn();
    render(
      <RequestReview
        blocks={blocks}
        request={buildMatchRequest(blocks)}
        sending={false}
        error={null}
        onBack={vi.fn()}
        onSend={onSend}
      />,
    );
    return onSend;
  }

  it("lists the members with missing required elements and keeps Send enabled", () => {
    renderReview([
      buildMemberBlock(complete),
      buildMemberBlock({
        ...complete,
        family: "Marquez",
        given: "Elena",
        birthDate: "",
        payor: {},
      }),
    ]);

    expect(
      screen.getByText(
        "Elements that the IG profiles require are missing. The request can still be sent.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "MemberBundle 2 (Marquez, Elena): Patient.birthDate, Coverage.payor",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/MemberBundle 1 /)).toBeNull();
    expect(screen.getByText("2 required elements missing")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("shows no notice when no element is missing", () => {
    renderReview([buildMemberBlock(complete)]);

    expect(
      screen.queryByText(/Elements that the IG profiles require/),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("keeps the parentheses of a label that already has them", () => {
    renderReview([buildMemberBlock({ ...complete, family: "", given: "" })]);

    expect(
      screen.getByText("MemberBundle 1 (no name): Patient.name"),
    ).toBeInTheDocument();
  });
});
