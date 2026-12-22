import type { B2bScenario, Person } from "@/lib/sign-in";

/** The `hl7-b2b` object as the tester holds it. It is sent as it is, so any member can be wrong. */
export type B2bObject = Record<string, unknown>;

export const DEFAULT_B2B_SCOPES: Record<B2bScenario, string> = {
  provider: "system/*.rs",
  payer:
    "system/Group.cruds system/Patient.rs system/Practitioner.rs system/PractitionerRole.rs system/Organization.rs",
};

export const B2B_TEXT_MEMBERS = [
  "version",
  "organization_id",
  "organization_name",
  "subject_id",
  "subject_name",
  "subject_role",
] as const;
export type B2bTextMember = (typeof B2B_TEXT_MEMBERS)[number];

const PURPOSE_MEMBER = "purpose_of_use";

// The HL7 ActReason code for treatment, which the FAST security IG uses in its example, not a value of any server
export const DEFAULT_PURPOSE_OF_USE = "urn:oid:2.16.840.1.113883.5.8#TREAT";

export const DEFAULT_B2B_OBJECT: B2bObject = {
  version: "1",
  purpose_of_use: [DEFAULT_PURPOSE_OF_USE],
};

const NPI_PREFIX = "urn:oid:2.16.840.1.113883.4.6#";

/** The identifier form of an NPI in the `hl7-b2b` object. */
export function npiIdentifier(npi: string): string {
  return `${NPI_PREFIX}${npi}`;
}

/** The NPI of an identifier in the form of `npiIdentifier`, else an empty string. */
export function npiFromIdentifier(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith(NPI_PREFIX)) {
    return "";
  }
  const npi = value.slice(NPI_PREFIX.length);
  return /^\d+$/.test(npi) ? npi : "";
}

const NONE = "";

// A FHIR id cannot hold this character, so a value cannot join two ids by chance
const PAIR_SEPARATOR = "|";

/** One requester: an Organization, with a Practitioner that represents it or with none. */
export interface RequesterOption {
  value: string;
  organization: Person;
  practitioner?: Person;
}

function organizationValues(organization: Person) {
  return {
    organization_id: organization.npi ? npiIdentifier(organization.npi) : NONE,
    organization_name: organization.name,
  };
}

function subjectValues(practitioner: Person | undefined) {
  return {
    subject_id: practitioner?.npi ? npiIdentifier(practitioner.npi) : NONE,
    subject_name: practitioner?.name ?? NONE,
  };
}

function apply(body: B2bObject, values: Record<string, string>): B2bObject {
  return Object.entries(values).reduce(
    (result, [member, value]) =>
      writeText(result, member as B2bTextMember, value),
    body,
  );
}

/**
 * The one list of the requester choices. The organizational requestor is the
 * Organization that the named subject represents, so a Practitioner shows only
 * with its own Organization. An Organization with no such Practitioner gives
 * one option with no subject.
 */
export function requesterOptions(people?: {
  organizations?: Person[];
  practitioners?: Person[];
}): RequesterOption[] {
  const practitioners = people?.practitioners ?? [];
  return (people?.organizations ?? []).flatMap((organization) => {
    const linked = practitioners.filter(
      (entry) => entry.organization === organization.id,
    );
    return linked.length === 0
      ? [{ value: organization.id, organization }]
      : linked.map((practitioner) => ({
          value: `${organization.id}${PAIR_SEPARATOR}${practitioner.id}`,
          organization,
          practitioner,
        }));
  });
}

/** A payer requests for itself, so each option has no Practitioner. */
export function payerOptions(people?: {
  payers?: Person[];
}): RequesterOption[] {
  return (people?.payers ?? []).map((organization) => ({
    value: organization.id,
    organization,
  }));
}

/** Writes the organization members and the subject members of the option, or removes the subject members. */
export function applyRequester(
  body: B2bObject,
  option: RequesterOption,
): B2bObject {
  const withOrganization = apply(body, organizationValues(option.organization));
  // A role with no subject is not a conformant object
  return apply(withOrganization, {
    ...subjectValues(option.practitioner),
    ...(option.practitioner ? {} : { subject_role: NONE }),
  });
}

function matches(body: B2bObject, values: Record<string, string>): boolean {
  return Object.entries(values).every(
    ([member, value]) => readText(body, member as B2bTextMember) === value,
  );
}

/** The first option whose members equal the members of the object. */
export function selectedRequester(
  body: B2bObject,
  options: RequesterOption[],
): RequesterOption | undefined {
  return options.find((option) =>
    matches(body, {
      ...organizationValues(option.organization),
      ...subjectValues(option.practitioner),
    }),
  );
}

function objectOf(option: RequesterOption): B2bObject {
  return writePurposes(applyRequester({ version: "1" }, option), [
    DEFAULT_PURPOSE_OF_USE,
  ]);
}

/**
 * True when the object is exactly the object of one option, so that the fields
 * add nothing the select does not show. Member order does not matter.
 */
export function isSelectObject(
  body: B2bObject,
  options: RequesterOption[],
): boolean {
  const keys = Object.keys(body);
  return options.some((option) => {
    const expected = objectOf(option);
    return (
      keys.length === Object.keys(expected).length &&
      keys.every(
        (key) => JSON.stringify(body[key]) === JSON.stringify(expected[key]),
      )
    );
  });
}

/** The first option with a Practitioner, else the first option, else the plain default. */
export function defaultB2bObject(options: RequesterOption[]): B2bObject {
  const option = options.find((entry) => entry.practitioner) ?? options[0];
  return option ? objectOf(option) : DEFAULT_B2B_OBJECT;
}

export function isB2bObject(value: unknown): value is B2bObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readText(body: B2bObject, member: B2bTextMember): string {
  const value = body[member];
  return typeof value === "string" ? value : "";
}

export function readPurposes(body: B2bObject): string[] {
  const value = body[PURPOSE_MEMBER];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

/** An empty value removes the member, so that the object can lack it. A member that exists keeps its place. */
function setMember(
  body: B2bObject,
  member: string,
  value: unknown,
  empty: boolean,
): B2bObject {
  if (empty) {
    const { [member]: _removed, ...rest } = body;
    return rest;
  }
  return { ...body, [member]: value };
}

export function writeText(
  body: B2bObject,
  member: B2bTextMember,
  value: string,
): B2bObject {
  return setMember(body, member, value, value === "");
}

export function writePurposes(body: B2bObject, values: string[]): B2bObject {
  return setMember(body, PURPOSE_MEMBER, values, values.length === 0);
}

/** True when the object has a member that the form fields cannot show as it is. */
export function hasUnshownMember(body: B2bObject): boolean {
  return Object.entries(body).some(([name, value]) =>
    name === PURPOSE_MEMBER
      ? !Array.isArray(value) || value.some((item) => typeof item !== "string")
      : !(B2B_TEXT_MEMBERS as readonly string[]).includes(name) ||
        typeof value !== "string",
  );
}

export function parsePurposes(text: string): string[] {
  return text
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}
