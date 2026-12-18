import type { Group, Parameters } from "fhir/r4";
import { describe, expect, it } from "vitest";
import {
  dateToInstant,
  EXPORT_RESOURCE_TYPES,
  EXPORT_TYPES,
  emptyExportBody,
  exportSummary,
  hasParameter,
  hasUnshownParameter,
  instantToDate,
  isEditable,
  patientMembers,
  readExportFields,
  writeExportField,
} from "./data-export";

const SNAPSHOT = "hl7.fhir.us.davinci-pdex#provider-snapshot";

function body(...parameter: object[]): Parameters {
  return { resourceType: "Parameters", parameter } as Parameters;
}

describe("emptyExportBody", () => {
  it("has the exportType provider-snapshot and no other parameter", () => {
    expect(emptyExportBody()).toEqual(
      body({ name: "exportType", valueCanonical: SNAPSHOT }),
    );
  });
});

describe("type lists", () => {
  it("lists the three exportType values, snapshot first", () => {
    expect(EXPORT_TYPES.map(({ value }) => value)).toEqual([
      SNAPSHOT,
      "hl7.fhir.us.davinci-pdex#provider-download",
      "hl7.fhir.us.davinci-pdex#provider-delta",
    ]);
  });

  it("lists each resource type once", () => {
    expect(new Set(EXPORT_RESOURCE_TYPES).size).toBe(
      EXPORT_RESOURCE_TYPES.length,
    );
    expect(EXPORT_RESOURCE_TYPES).toEqual([
      "AllergyIntolerance",
      "CarePlan",
      "CareTeam",
      "Condition",
      "Coverage",
      "Device",
      "DiagnosticReport",
      "DocumentReference",
      "Encounter",
      "ExplanationOfBenefit",
      "Goal",
      "Group",
      "Immunization",
      "Location",
      "Medication",
      "MedicationDispense",
      "MedicationRequest",
      "Observation",
      "Organization",
      "Patient",
      "Practitioner",
      "PractitionerRole",
      "Procedure",
      "Provenance",
      "QuestionnaireResponse",
      "RelatedPerson",
      "ServiceRequest",
      "Specimen",
    ]);
  });
});

describe("readExportFields", () => {
  it("reads every field from its parameter form", () => {
    expect(
      readExportFields(
        body(
          { name: "exportType", valueCanonical: SNAPSHOT },
          { name: "_since", valueInstant: "2026-12-01T00:00:00Z" },
          { name: "_until", valueInstant: "2026-12-02T00:00:00Z" },
          { name: "_type", valueString: "Patient, Condition" },
          { name: "_typeFilter", valueString: "Observation?status=final" },
          { name: "patient", valueReference: { reference: "Patient/a" } },
          { name: "patient", valueReference: { reference: "Patient/b" } },
        ),
      ),
    ).toEqual({
      exportType: SNAPSHOT,
      since: "2026-12-01T00:00:00Z",
      until: "2026-12-02T00:00:00Z",
      types: ["Patient", "Condition"],
      typeFilter: "Observation?status=final",
      patients: ["Patient/a", "Patient/b"],
    });
  });

  it("reads an empty field when the parameter is missing or has another form", () => {
    expect(
      readExportFields(
        body(
          { name: "_since", valueDateTime: "2026-12-01" },
          { name: "patient", valueReference: { display: "no reference" } },
        ),
      ),
    ).toEqual({
      exportType: "",
      since: "",
      until: "",
      types: [],
      typeFilter: "",
      patients: [],
    });
  });

  it("joins a repeated _type and reads a body that is not a Parameters", () => {
    expect(
      readExportFields(
        body(
          { name: "_type", valueString: "Patient" },
          { name: "_type", valueString: "Condition,Coverage" },
        ),
      ).types,
    ).toEqual(["Patient", "Condition", "Coverage"]);
    expect(
      readExportFields({ parameter: "x" } as unknown as Parameters).types,
    ).toEqual([]);
    expect(
      readExportFields({ parameter: [null, "x", 3] } as unknown as Parameters)
        .exportType,
    ).toBe("");
  });
});

describe("writeExportField", () => {
  const full = body(
    { name: "exportType", valueCanonical: SNAPSHOT },
    { name: "other", valueString: "kept" },
    { name: "_since", valueInstant: "2026-12-01T00:00:00Z" },
  );

  it("writes the parameter forms", () => {
    let result = emptyExportBody();
    result = writeExportField(result, "since", "2026-12-01T00:00:00Z");
    result = writeExportField(result, "until", "2026-12-02T00:00:00Z");
    result = writeExportField(result, "types", ["Patient", "Condition"]);
    result = writeExportField(result, "typeFilter", "Observation?status=final");
    result = writeExportField(result, "patients", ["Patient/a", "Patient/b"]);
    result = writeExportField(
      result,
      "exportType",
      "hl7.fhir.us.davinci-pdex#provider-delta",
    );
    expect(result.parameter).toEqual([
      {
        name: "exportType",
        valueCanonical: "hl7.fhir.us.davinci-pdex#provider-delta",
      },
      { name: "_since", valueInstant: "2026-12-01T00:00:00Z" },
      { name: "_until", valueInstant: "2026-12-02T00:00:00Z" },
      { name: "_type", valueString: "Patient,Condition" },
      { name: "_typeFilter", valueString: "Observation?status=final" },
      { name: "patient", valueReference: { reference: "Patient/a" } },
      { name: "patient", valueReference: { reference: "Patient/b" } },
    ]);
  });

  it("keeps every other parameter and the place of the field", () => {
    const result = writeExportField(full, "since", "2026-12-05T00:00:00Z");
    expect(result.parameter).toEqual([
      { name: "exportType", valueCanonical: SNAPSHOT },
      { name: "other", valueString: "kept" },
      { name: "_since", valueInstant: "2026-12-05T00:00:00Z" },
    ]);
  });

  it("takes the parameter out for an empty value and does not trim a value", () => {
    expect(writeExportField(full, "since", "").parameter).toEqual([
      { name: "exportType", valueCanonical: SNAPSHOT },
      { name: "other", valueString: "kept" },
    ]);
    expect(writeExportField(full, "since", " x ").parameter?.[2]).toEqual({
      name: "_since",
      valueInstant: " x ",
    });
    expect(writeExportField(full, "types", []).parameter).toEqual(
      full.parameter,
    );
  });

  it("keeps a parameter that the field cannot show", () => {
    const odd = body(
      { name: "patient", valueReference: { display: "no reference" } },
      { name: "_since", valueDateTime: "2026-12-01" },
      { name: "exportType", valueString: "text" },
      { name: "patient", valueReference: { reference: "Patient/a" } },
    );
    expect(writeExportField(odd, "patients", []).parameter).toEqual([
      { name: "patient", valueReference: { display: "no reference" } },
      { name: "_since", valueDateTime: "2026-12-01" },
      { name: "exportType", valueString: "text" },
    ]);
    expect(
      writeExportField(odd, "since", "2026-12-02T00:00:00Z").parameter,
    ).toContainEqual({ name: "_since", valueDateTime: "2026-12-01" });
  });

  it("returns a body unchanged when parameter is not an array", () => {
    const odd = {
      resourceType: "Parameters",
      parameter: { name: "exportType", valueCanonical: SNAPSHOT },
    } as unknown as Parameters;
    expect(isEditable(odd)).toBe(false);
    expect(isEditable({} as Parameters)).toBe(true);
    expect(isEditable(emptyExportBody())).toBe(true);
    expect(writeExportField(odd, "since", "2026-12-01T00:00:00Z")).toEqual(odd);
  });

  it("keeps the whole parameter of a value that stays in the list", () => {
    const shown = {
      name: "patient",
      valueReference: { reference: "http://x/fhir/Patient/x", display: "X" },
    };
    const result = writeExportField(body(shown), "patients", [
      "http://x/fhir/Patient/x",
      "Patient/a",
    ]);
    expect(result.parameter).toEqual([
      shown,
      { name: "patient", valueReference: { reference: "Patient/a" } },
    ]);
    expect(
      writeExportField(result, "patients", ["Patient/a"]).parameter,
    ).toEqual([
      { name: "patient", valueReference: { reference: "Patient/a" } },
    ]);
  });

  it("starts a body that has no parameter list", () => {
    expect(
      writeExportField({} as Parameters, "typeFilter", "Patient?").parameter,
    ).toEqual([{ name: "_typeFilter", valueString: "Patient?" }]);
  });
});

describe("patientMembers", () => {
  it("lists the Patient members only", () => {
    const group = {
      resourceType: "Group",
      member: [
        { entity: { reference: "Patient/a" } },
        { entity: { reference: "Practitioner/p" } },
        { entity: { reference: "http://x/fhir/Patient/b" } },
        { entity: { display: "none" } },
      ],
    } as Group;
    expect(patientMembers(group)).toEqual([
      "Patient/a",
      "http://x/fhir/Patient/b",
    ]);
    expect(patientMembers({ resourceType: "Group" } as Group)).toEqual([]);
  });
});

describe("exportSummary", () => {
  it("shows the exportType without its prefix and the types", () => {
    expect(exportSummary(emptyExportBody())).toBe(
      "provider-snapshot, all types",
    );
    expect(
      exportSummary(
        writeExportField(emptyExportBody(), "types", ["Patient", "Condition"]),
      ),
    ).toBe("provider-snapshot, Patient, Condition");
    expect(exportSummary(body())).toBe("no exportType, all types");
  });
});

describe("hasParameter and hasUnshownParameter", () => {
  const odd = body(
    { name: "patient", valueReference: { identifier: { value: "1" } } },
    { name: "_type", valueCode: "Patient" },
    { name: "_type", valueString: "Condition" },
  );

  it("finds a parameter of the field in any form", () => {
    expect(hasParameter(odd, "patients")).toBe(true);
    expect(hasParameter(odd, "types")).toBe(true);
    expect(hasParameter(emptyExportBody(), "patients")).toBe(false);
    expect(hasParameter({} as Parameters, "types")).toBe(false);
  });

  it("finds a parameter that the field cannot show", () => {
    expect(hasUnshownParameter(odd, "patients")).toBe(true);
    expect(hasUnshownParameter(odd, "types")).toBe(true);
    expect(
      hasUnshownParameter(
        body({ name: "patient", valueReference: { reference: "Patient/a" } }),
        "patients",
      ),
    ).toBe(false);
  });
});

describe("instant and date converters", () => {
  it.each([
    ["2026-12-01T00:00:00Z", "2026-12-01"],
    ["2026-12-01T10:30:00Z", "2026-12-01"],
    ["2026-12-01T00:00:00+00:00", "2026-12-01"],
    ["2026-12-01", "2026-12-01"],
    ["20261-12-01T00:00:00Z", ""],
    ["not an instant", ""],
    ["", ""],
  ])("gives the date part of %j as %j", (instant, date) => {
    expect(instantToDate(instant)).toBe(date);
  });

  it("turns a date into a midnight instant, and nothing into nothing", () => {
    expect(dateToInstant("2026-12-01")).toBe("2026-12-01T00:00:00Z");
    expect(dateToInstant("")).toBe("");
  });
});
