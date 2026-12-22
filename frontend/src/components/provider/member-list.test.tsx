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

const complete: MemberFields = {
  ...base,
  family: "Marquez",
  given: "Elena",
  birthDate: "1979-03-14",
  gender: "female",
  memberId: "LHP-204817",
  payor: { display: "Payer" },
};

describe("MemberList", () => {
  it("shows the empty fields when no required element is missing", () => {
    render(
      <MemberList
        members={[{ key: 1, block: buildMemberBlock(complete) }]}
        selectedKey={1}
        onSelect={vi.fn()}
        onAdd={vi.fn()}
        onClear={vi.fn()}
      />,
    );

    const row = screen.getByRole("button", {
      name: "Member 1: Marquez, Elena, 3 empty fields",
    });
    expect(row).toHaveTextContent("3 empty fields");
    expect(row).not.toHaveTextContent("required element");
  });

  it("says 1 required element missing in the singular, in the warning color", () => {
    render(
      <MemberList
        members={[
          { key: 1, block: buildMemberBlock({ ...complete, gender: "" }) },
        ]}
        selectedKey={1}
        onSelect={vi.fn()}
        onAdd={vi.fn()}
        onClear={vi.fn()}
      />,
    );

    const row = screen.getByRole("button", {
      name: "Member 1: Marquez, Elena, 1 required element missing",
    });
    expect(screen.getByText("1 required element missing")).toHaveClass(
      "text-warning-text",
    );
    expect(row).not.toHaveTextContent("empty field");
  });

  it("shows one line for each member with its details", () => {
    renderList();
    const first = screen.getByRole("button", {
      name: "Member 1: Marquez, Elena, 2 required elements missing",
    });
    expect(first).toHaveTextContent("1979-03-14 - LHP-204817");
    expect(first).toHaveTextContent("2 required elements missing");
    expect(
      screen.getByRole("button", {
        name: "Member 2: (no name), 5 required elements missing",
      }),
    ).toHaveTextContent("5 required elements missing");
  });

  it("marks the selected member", () => {
    renderList();
    expect(
      screen.getByRole("button", {
        name: "Member 2: (no name), 5 required elements missing",
      }),
    ).toHaveAttribute("aria-current", "true");
    expect(
      screen.getByRole("button", {
        name: "Member 1: Marquez, Elena, 2 required elements missing",
      }),
    ).not.toHaveAttribute("aria-current");
  });

  it("calls back for select, add and clear", () => {
    const { onSelect, onAdd, onClear } = renderList();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Member 1: Marquez, Elena, 2 required elements missing",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear request" }));
    expect(onSelect).toHaveBeenCalledWith(4);
    expect(onAdd).toHaveBeenCalledOnce();
    expect(onClear).toHaveBeenCalledOnce();
  });
});
