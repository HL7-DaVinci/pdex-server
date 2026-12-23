import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { buildMemberBlock, type MemberFields } from "@/lib/provider-match";
import { MemberList } from "./member-list";

const base: MemberFields = {
  family: "",
  given: "",
  birthDate: "",
  gender: "",
  providerPatientId: "",
  memberId: "",
  payor: {},
  practitionerNpi: "1",
  organizationNpi: "2",
  attestedOn: "2026-12-15",
};
const members = [
  {
    key: 4,
    block: buildMemberBlock({
      ...base,
      family: "Marquez",
      given: "Elena",
      birthDate: "1979-03-14",
      memberId: "LHP-204817",
    }),
  },
  { key: 7, block: buildMemberBlock(base) },
  {
    key: 9,
    block: buildMemberBlock({
      ...base,
      family: "Okafor",
      given: "Tomas",
      birthDate: "1980-01-01",
      gender: "male",
      memberId: "M-1",
      payor: { display: "Payer" },
    }),
  },
];

function renderList() {
  const handlers = {
    onSelect: vi.fn(),
    onAdd: vi.fn(),
    onClear: vi.fn(),
  };
  render(<MemberList members={members} selectedKey={7} {...handlers} />);
  return handlers;
}

describe("MemberList", () => {
  it("shows one line for each member and marks the selected one", () => {
    renderList();
    const first = screen.getByRole("button", {
      name: "Member 1: Elena Marquez, 2 required elements missing",
    });
    expect(first).toHaveTextContent("1979-03-14 - LHP-204817");
    expect(first).toHaveTextContent("2 required elements missing");
    expect(first).not.toHaveTextContent("empty field");
    expect(first).not.toHaveAttribute("aria-current");
    expect(
      screen.getByRole("button", {
        name: "Member 2: (no name), 5 required elements missing",
      }),
    ).toHaveAttribute("aria-current", "true");
    expect(
      screen.getByRole("button", {
        name: "Member 3: Tomas Okafor, 3 empty fields",
      }),
    ).toBeInTheDocument();
  });

  it("calls back for select, add and clear", () => {
    const { onSelect, onAdd, onClear } = renderList();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Member 1: Elena Marquez, 2 required elements missing",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear request" }));
    expect(onSelect).toHaveBeenCalledWith(4);
    expect(onAdd).toHaveBeenCalledOnce();
    expect(onClear).toHaveBeenCalledOnce();
  });
});
