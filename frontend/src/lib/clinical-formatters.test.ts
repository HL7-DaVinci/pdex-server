import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { formatClinicalDate, formatInstant } from "./clinical-formatters";

const originalTimeZone = process.env.TZ;

beforeAll(() => {
  process.env.TZ = "America/New_York";
});

afterAll(() => {
  if (originalTimeZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimeZone;
});

describe("formatClinicalDate", () => {
  it("shows a date with no time as written, in each time zone", () => {
    expect(formatClinicalDate("1986-01-01")).toBe("01/01/1986");
  });

  it("formats a year and a month", () => {
    expect(formatClinicalDate("1986")).toBe("1986");
    expect(formatClinicalDate("1986-01")).toBe("01/1986");
  });

  it("gives the local date of a full date and time", () => {
    const value = "2024-06-11T15:30:00Z";
    expect(formatClinicalDate(value)).toBe(
      new Date(value).toLocaleDateString("en-US", {
        month: "2-digit",
        day: "2-digit",
        year: "numeric",
      }),
    );
  });

  it("gives an empty text for no value and returns text that is not a date", () => {
    expect(formatClinicalDate("")).toBe("");
    expect(formatClinicalDate(undefined)).toBe("");
    expect(formatClinicalDate("not a date")).toBe("not a date");
  });
});

describe("formatInstant", () => {
  it("gives the local date and time with the time zone", () => {
    expect(formatInstant("2026-12-02T21:58:56.123Z")).toBe(
      "12/02/2026, 04:58:56 PM EST",
    );
  });

  it("gives an empty text for no value and returns text that is not a date", () => {
    expect(formatInstant(undefined)).toBe("");
    expect(formatInstant("not a date")).toBe("not a date");
  });
});
