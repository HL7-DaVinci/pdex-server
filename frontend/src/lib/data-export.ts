import type { Group, Parameters, ParametersParameter } from "fhir/r4";

const EXPORT_TYPE_PREFIX = "hl7.fhir.us.davinci-pdex#";

export const EXPORT_TYPES = [
  {
    value: `${EXPORT_TYPE_PREFIX}provider-snapshot`,
    hint: "to download data for viewing",
  },
  {
    value: `${EXPORT_TYPE_PREFIX}provider-download`,
    hint: "data that will be stored as part of the patient record",
  },
  {
    value: `${EXPORT_TYPE_PREFIX}provider-delta`,
    hint: "new or updated data, needs _since",
  },
] as const;

export const EXPORT_RESOURCE_TYPES = [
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
];

export interface ExportFields {
  exportType: string;
  since: string;
  until: string;
  types: string[];
  typeFilter: string;
  patients: string[];
}

interface Spec {
  name: string;
  read: (parameter: ParametersParameter) => string | undefined;
  make: (value: string) => ParametersParameter;
}

const text = (value: unknown) =>
  typeof value === "string" ? value : undefined;

const SPECS: Record<
  "exportType" | "since" | "until" | "types" | "typeFilter" | "patients",
  Spec
> = {
  exportType: {
    name: "exportType",
    read: (p) => text(p.valueCanonical),
    make: (value) => ({ name: "exportType", valueCanonical: value }),
  },
  since: {
    name: "_since",
    read: (p) => text(p.valueInstant),
    make: (value) => ({ name: "_since", valueInstant: value }),
  },
  until: {
    name: "_until",
    read: (p) => text(p.valueInstant),
    make: (value) => ({ name: "_until", valueInstant: value }),
  },
  types: {
    name: "_type",
    read: (p) => text(p.valueString),
    make: (value) => ({ name: "_type", valueString: value }),
  },
  typeFilter: {
    name: "_typeFilter",
    read: (p) => text(p.valueString),
    make: (value) => ({ name: "_typeFilter", valueString: value }),
  },
  patients: {
    name: "patient",
    read: (p) => text(p.valueReference?.reference),
    make: (value) => ({
      name: "patient",
      valueReference: { reference: value },
    }),
  },
};

export function emptyExportBody(): Parameters {
  return {
    resourceType: "Parameters",
    parameter: [SPECS.exportType.make(EXPORT_TYPES[0].value)],
  };
}

// Edit JSON can give any shape, so each entry is checked
function entries(body: Parameters): ParametersParameter[] {
  return Array.isArray(body.parameter) ? body.parameter : [];
}

function isShown(parameter: unknown, spec: Spec): boolean {
  return (
    typeof parameter === "object" &&
    parameter !== null &&
    (parameter as ParametersParameter).name === spec.name &&
    spec.read(parameter as ParametersParameter) !== undefined
  );
}

function values(body: Parameters, spec: Spec): string[] {
  return entries(body)
    .filter((parameter) => isShown(parameter, spec))
    .map((parameter) => spec.read(parameter) as string);
}

/** False when `parameter` is not an array: a field edit would replace what Edit JSON made. */
export function isEditable(body: Parameters): boolean {
  return body.parameter === undefined || Array.isArray(body.parameter);
}

/** True when the body has a parameter with the name of the field, in any form. */
export function hasParameter(
  body: Parameters,
  field: keyof ExportFields,
): boolean {
  return entries(body).some(
    (parameter) => parameter?.name === SPECS[field].name,
  );
}

/** True when the body has a parameter with the name of the field in a form that the field cannot show. */
export function hasUnshownParameter(
  body: Parameters,
  field: keyof ExportFields,
): boolean {
  return entries(body).some(
    (parameter) =>
      parameter?.name === SPECS[field].name &&
      !isShown(parameter, SPECS[field]),
  );
}

const splitList = (list: string[]) =>
  list
    .flatMap((value) => value.split(","))
    .map((part) => part.trim())
    .filter(Boolean);

export function readExportFields(body: Parameters): ExportFields {
  return {
    exportType: values(body, SPECS.exportType)[0] ?? "",
    since: values(body, SPECS.since)[0] ?? "",
    until: values(body, SPECS.until)[0] ?? "",
    types: splitList(values(body, SPECS.types)),
    typeFilter: values(body, SPECS.typeFilter).join(","),
    patients: values(body, SPECS.patients),
  };
}

/** Replaces the parameters that the field shows. Every other parameter stays. */
export function writeExportField<K extends keyof ExportFields>(
  body: Parameters,
  field: K,
  value: ExportFields[K],
): Parameters {
  if (!isEditable(body)) return body;
  const spec = SPECS[field];
  const list = (Array.isArray(value) ? value : [value]) as string[];
  const written = field === "types" ? [list.join(",")] : list;
  const current = entries(body);
  // A value that stays keeps its whole parameter, also parts the field cannot show
  const unused = current.filter((parameter) => isShown(parameter, spec));
  const next = written.filter(Boolean).map((value) => {
    const at = unused.findIndex((parameter) => spec.read(parameter) === value);
    return at < 0 ? spec.make(value) : unused.splice(at, 1)[0];
  });
  const first = current.findIndex((parameter) => isShown(parameter, spec));
  const kept = current.filter((parameter) => !isShown(parameter, spec));
  kept.splice(first < 0 ? kept.length : first, 0, ...next);
  return { ...body, parameter: kept };
}

const PATIENT_REFERENCE = /(^|\/)Patient\/[^/]+$/;

export function patientMembers(group: Group): string[] {
  return (group.member ?? [])
    .map((member) => member.entity?.reference)
    .filter(
      (reference): reference is string =>
        reference !== undefined && PATIENT_REFERENCE.test(reference),
    );
}

/** The line of a job in the job list: the exportType and the types. */
export function exportSummary(body: Parameters): string {
  const { exportType, types } = readExportFields(body);
  const type = exportType
    ? exportType.slice(exportType.indexOf("#") + 1)
    : "no exportType";
  return `${type}, ${types.join(", ") || "all types"}`;
}

// String slicing only: a Date object would let the local time zone move the day.
export const dateToInstant = (date: string): string =>
  date ? `${date}T00:00:00Z` : "";

export const instantToDate = (instant: string): string =>
  /^\d{4}-\d{2}-\d{2}/.exec(instant)?.[0] ?? "";
