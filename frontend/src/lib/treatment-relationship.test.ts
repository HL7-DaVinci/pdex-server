import type { Group } from "fhir/r4";
import { describe, expect, it } from "vitest";
import {
  addProvider,
  listedProviders,
  listMember,
  newList,
  removeProvider,
  setInactive,
  TREATMENT_RELATIONSHIP_PROFILE,
} from "./treatment-relationship";

const details = {
  url: "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/treatment-relationship-details",
  valueString: "Primary care",
};
const group = {
  resourceType: "Group",
  id: "g-1",
  meta: { versionId: "3" },
  type: "practitioner",
  actual: true,
  name: "Kept",
  extension: [{ url: "urn:x", valueString: "kept" }],
  quantity: 9,
  member: [
    { entity: { reference: "PractitionerRole/r-1", extension: [details] } },
  ],
} as Group;

describe("newList", () => {
  it("has exactly the elements of a new list", () => {
    expect(
      newList(
        "Organization/o-1",
        "Patient/p-1",
        "Practitioner/d-1",
        new Date(2030, 0, 5, 23, 59),
      ),
    ).toEqual({
      resourceType: "Group",
      meta: {
        profile: [
          "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-treatment-relationship",
        ],
      },
      active: true,
      type: "practitioner",
      actual: true,
      quantity: 1,
      managingEntity: { reference: "Organization/o-1" },
      characteristic: [
        {
          code: {
            coding: [
              {
                system:
                  "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/PdexMemberAttributionCS",
                code: "pdex-member",
                display: "PDex Member",
              },
            ],
          },
          valueReference: { reference: "Patient/p-1" },
          exclude: false,
          period: { start: "2030-01-05" },
        },
      ],
      member: [{ entity: { reference: "Practitioner/d-1" }, inactive: false }],
    });
    expect(TREATMENT_RELATIONSHIP_PROFILE).not.toContain("|");
  });
});

describe("listMember", () => {
  it("gives the reference of the pdex-member characteristic", () => {
    const list = newList(
      "Organization/o",
      "Patient/p",
      "Practitioner/d",
      new Date(),
    );
    list.characteristic?.unshift({
      code: { coding: [{ code: "other" }] },
      valueReference: { reference: "Patient/wrong" },
      exclude: false,
    });
    expect(listMember(list)).toBe("Patient/p");
  });

  it.each([
    ["no characteristic", {}],
    ["no coding", { characteristic: [{}] }],
  ])("gives nothing with %s", (_name, value) => {
    expect(listMember(value as Group)).toBeUndefined();
  });
});

describe("member changes", () => {
  const before = JSON.stringify(group);

  it("adds an active provider and counts the members", () => {
    const next = addProvider(group, "Practitioner/d-2");

    expect(next).toEqual({
      ...group,
      quantity: 2,
      member: [
        group.member?.[0],
        { entity: { reference: "Practitioner/d-2" }, inactive: false },
      ],
    });
    expect(JSON.stringify(group)).toBe(before);
  });

  it("adds to a list with no member", () => {
    const { member: _member, ...empty } = group;
    expect(addProvider(empty as Group, "Practitioner/d")).toMatchObject({
      quantity: 1,
    });
  });

  it("sets one member inactive and keeps the details", () => {
    const next = setInactive(group, 0, true);

    expect(next).toEqual({
      ...group,
      quantity: 1,
      member: [{ ...group.member?.[0], inactive: true }],
    });
    expect(setInactive(next, 0, false).member?.[0].inactive).toBe(false);
    expect(JSON.stringify(group)).toBe(before);
  });

  it("leaves out member when the last one is removed", () => {
    const next = removeProvider(group, 0);

    expect(next).not.toHaveProperty("member");
    expect(next).toMatchObject({
      quantity: 0,
      name: "Kept",
      extension: group.extension,
    });
    expect(JSON.stringify(group)).toBe(before);
  });
});

describe("listedProviders", () => {
  it("gives each relative reference with no version, active or not", () => {
    expect(
      listedProviders({
        ...group,
        member: [
          { entity: { reference: "PractitionerRole/r-1" } },
          { entity: { reference: "Practitioner/d-1/_history/2" } },
          { entity: { reference: "Practitioner/d-2" }, inactive: true },
          { entity: { reference: "http://x.test/fhir/Practitioner/d-3" } },
          { entity: { identifier: { value: "1" } } },
          {} as NonNullable<Group["member"]>[number],
        ],
      }),
    ).toEqual(["PractitionerRole/r-1", "Practitioner/d-1", "Practitioner/d-2"]);
  });
});
