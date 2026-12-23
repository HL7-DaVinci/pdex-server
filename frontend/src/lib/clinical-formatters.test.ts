import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  formatClinicalDate,
  formatInstant,
  formatPatientName,
} from "./clinical-formatters";

const originalTimeZone = process.env.TZ;

beforeAll(() => {
  process.env.TZ = "America/New_York";
});

afterAll(() => {
  if (originalTimeZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimeZone;
});

describe("formatPatientName", () => {
  it("puts the given names before the family name, and prefers text", () => {
    const format = (name: object) => formatPatientName([name]);
    expect(format({ family: "Doe", given: ["Jane", "Q"] })).toBe("Jane Q Doe");
    expect(format({ given: ["Jane"] })).toBe("Jane");
    expect(format({ family: "Doe" })).toBe("Doe");
    expect(format({})).toBe("Unknown");
    expect(format({ text: "Dr. Doe", family: "Doe" })).toBe("Dr. Doe");
  });

  it("takes the official name, then the usual one, then the first", () => {
    const nickname = { use: "nickname" as const, text: "Nick" };
    const usual = { use: "usual" as const, text: "Usual" };
    const official = { use: "official" as const, text: "Official" };
    expect(formatPatientName([nickname, usual, official])).toBe("Official");
    expect(formatPatientName([nickname, usual])).toBe("Usual");
    expect(formatPatientName([nickname])).toBe("Nick");
  });
});

describe("formatClinicalDate", () => {
  it("shows a date with no time as written, and a time as the local date", () => {
    expect(formatClinicalDate("1986-01-01")).toBe("01/01/1986");
    expect(formatClinicalDate("1986-01")).toBe("01/1986");
    expect(formatClinicalDate("1986")).toBe("1986");
    expect(formatClinicalDate("2024-06-11T02:30:00Z")).toBe("06/10/2024");
  });

  it("gives an empty text for no value and returns text that is not a date", () => {
    for (const format of [formatClinicalDate, formatInstant]) {
      expect(format(undefined)).toBe("");
      expect(format("not a date")).toBe("not a date");
    }
  });
});

describe("formatInstant", () => {
  it("gives the local date and time with the time zone", () => {
    expect(formatInstant("2026-12-02T21:58:56.123Z")).toBe(
      "12/02/2026, 04:58:56 PM EST",
    );
  });
});
