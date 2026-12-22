import { describe, expect, it } from "vitest";
import { npiFromIdentifier, npiIdentifier } from "./b2b-token";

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
