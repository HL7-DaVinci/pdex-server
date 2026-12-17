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
  it("shows one line for each member with its details", () => {
    renderList();
    const first = screen.getByRole("button", {
      name: "Member 1: Marquez, Elena, 5 empty fields",
    });
    expect(first).toHaveTextContent("1979-03-14 - LHP-204817");
    expect(first).toHaveTextContent("5 empty fields");
    expect(
      screen.getByRole("button", {
        name: "Member 2: (no name), 9 empty fields",
      }),
    ).toHaveTextContent("9 empty fields");
  });

  it("marks the selected member", () => {
    renderList();
    expect(
      screen.getByRole("button", {
        name: "Member 2: (no name), 9 empty fields",
      }),
    ).toHaveAttribute("aria-current", "true");
    expect(
      screen.getByRole("button", {
        name: "Member 1: Marquez, Elena, 5 empty fields",
      }),
    ).not.toHaveAttribute("aria-current");
  });

  it("calls back for select, add and clear", () => {
    const { onSelect, onAdd, onClear } = renderList();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Member 1: Marquez, Elena, 5 empty fields",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear request" }));
    expect(onSelect).toHaveBeenCalledWith(4);
    expect(onAdd).toHaveBeenCalledOnce();
    expect(onClear).toHaveBeenCalledOnce();
  });
});
