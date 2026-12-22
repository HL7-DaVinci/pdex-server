import { describe, expect, it } from "vitest";
import {
  DEFAULT_B2B_SCOPES,
  npiFromIdentifier,
  npiIdentifier,
  payerOptions,
} from "./b2b-token";

describe("npiFromIdentifier", () => {
  it("gives the NPI of the identifier form", () => {
    expect(npiFromIdentifier(npiIdentifier("1234567893"))).toBe("1234567893");
  });

  it.each([
    ["another URI", "urn:oid:2.16.840.1.113883.4.7#1234567893"],
    ["a bare number", "1234567893"],
    ["an empty string", ""],
    ["an empty NPI", npiIdentifier("")],
    ["a non-digit NPI", npiIdentifier("abc")],
    ["a number", 1234567893],
    ["undefined", undefined],
    ["an object", {}],
  ])("gives nothing for %s", (_name, value) => {
    expect(npiFromIdentifier(value)).toBe("");
  });
});

describe("payerOptions", () => {
  const payers = [
    { id: "pay-2", name: "Second Plan", npi: "1234567802" },
    { id: "pay-1", name: "First Plan", npi: "1234567801" },
  ];

  it("gives one option for each payer in the order of the answer", () => {
    expect(payerOptions({ payers })).toEqual([
      { value: "pay-2", organization: payers[0] },
      { value: "pay-1", organization: payers[1] },
    ]);
  });

  it.each([undefined, {}])("gives no option for %s", (people) => {
    expect(payerOptions(people)).toEqual([]);
  });

  it("has a write scope on Group for the payer only", () => {
    expect(DEFAULT_B2B_SCOPES).toEqual({
      provider: "system/*.rs",
      payer:
        "system/Group.cruds system/Patient.rs system/Practitioner.rs system/PractitionerRole.rs system/Organization.rs",
    });
  });
});
