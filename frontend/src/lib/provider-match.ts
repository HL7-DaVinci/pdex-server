import type {
  Consent,
  Coverage,
  Group,
  Organization,
  Parameters,
  Patient,
  Reference,
} from "fhir/r4";

export interface MemberBlock {
  patient: Patient;
  coverage: Coverage;
  consent: Consent;
}

export interface MemberFields {
  family: string;
  given: string;
  birthDate: string;
  gender: string;
  /** The patient identifier of the provider. */
  providerPatientId: string;
  /** `Coverage.subscriberId`. */
  memberId: string;
  payor: Reference;
  practitionerNpi: string;
  organizationNpi: string;
  attestedOn: string;
}

export type GroupBucket =
  | "matched"
  | "non-matched"
  | "consent-constrained"
  | "unknown";

export const PROVIDER_PATIENT_ID_SYSTEM =
  "http://example.org/provider-org/patient-ids";
export const NPI_SYSTEM = "http://hl7.org/fhir/sid/us-npi";
const REQUEST_PROFILE =
  "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/provider-parameters-multi-member-match-bundle-in";
const ATTESTATION_POLICY = "https://example.org/provider-attestation-policy";

const PROFILE_BASE = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/";
const PROFILE_BUCKETS = new Map<string, GroupBucket>([
  [`${PROFILE_BASE}pdex-provider-member-match`, "matched"],
  [`${PROFILE_BASE}pdex-provider-member-no-match`, "non-matched"],
  [`${PROFILE_BASE}pdex-member-opt-out`, "consent-constrained"],
]);
const RESULT_CODE_SYSTEM =
  "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/PdexMultiMemberMatchResultCS";
const CODE_BUCKETS = new Map<string, GroupBucket>([
  ["match", "matched"],
  ["nomatch", "non-matched"],
  ["consentconstraint", "consent-constrained"],
]);

type Key = string | number;
type Node = Record<Key, unknown>;

/** Where a field lives in the block. */
interface FieldWrite {
  path: Key[];
  /** The length of the path prefix that a write creates with `defaults`. */
  ownerLength?: number;
  /** The constant content of the owner. An owner that holds only this is removed. */
  defaults?: object;
}

const MB_TYPE = {
  coding: [
    { system: "http://terminology.hl7.org/CodeSystem/v2-0203", code: "MB" },
  ],
};
const NAME_OWNER = { ownerLength: 3, defaults: { use: "official" } };

function npiWrite(list: "performer" | "organization"): FieldWrite {
  return {
    path: ["consent", list, 0, "identifier", "value"],
    ownerLength: 3,
    defaults: { identifier: { system: NPI_SYSTEM } },
  };
}

function isEmpty(value: unknown): boolean {
  return (
    value === undefined ||
    value === "" ||
    (Array.isArray(value) && value.length === 0) ||
    (typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      Object.keys(value).length === 0)
  );
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) {
    return a === b;
  }
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  return (
    Array.isArray(a) === Array.isArray(b) &&
    aKeys.length === bKeys.length &&
    aKeys.every((key) => deepEqual((a as Node)[key], (b as Node)[key]))
  );
}

function getAt(root: Node, path: Key[]): unknown {
  let node: unknown = root;
  for (const key of path) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Node)[key];
  }
  return node;
}

function removeAt(root: Node, path: Key[]): void {
  const parents: Node[] = [root];
  for (const key of path.slice(0, -1)) {
    const next = parents[parents.length - 1][key];
    if (typeof next !== "object" || next === null) return;
    parents.push(next as Node);
  }
  for (let depth = path.length - 1; depth >= 0; depth--) {
    const parent = parents[depth];
    const key = path[depth];
    if (depth < path.length - 1 && !isEmpty(parent[key])) return;
    if (Array.isArray(parent)) {
      parent.splice(Number(key), 1);
    } else {
      delete parent[key];
    }
  }
}

function setAt(root: Node, write: FieldWrite, value: unknown): void {
  const { path, ownerLength = 0, defaults } = write;
  let node = root;
  path.slice(0, -1).forEach((key, index) => {
    // A missing node at or under the owner starts from its part of the defaults
    const fromDefaults =
      defaults && index >= ownerLength - 1
        ? getAt(defaults as Node, path.slice(ownerLength, index + 1))
        : undefined;
    if (typeof node[key] !== "object" || node[key] === null) {
      node[key] =
        typeof fromDefaults === "object"
          ? structuredClone(fromDefaults)
          : typeof path[index + 1] === "number"
            ? []
            : {};
    }
    node = node[key] as Node;
  });
  node[path[path.length - 1]] = value;
}

function write(root: Node, target: FieldWrite, value: unknown): void {
  if (!isEmpty(value)) {
    setAt(root, target, value);
    return;
  }
  removeAt(root, target.path);
  const { ownerLength, defaults } = target;
  if (ownerLength && defaults) {
    const owner = target.path.slice(0, ownerLength);
    if (deepEqual(getAt(root, owner), defaults)) removeAt(root, owner);
  }
}

function providerIdentifierIndex(block: MemberBlock): number {
  const list = getAt(block as unknown as Node, ["patient", "identifier"]);
  const identifiers = Array.isArray(list) ? list : [];
  const index = identifiers.findIndex(
    (identifier) =>
      getAt(identifier as Node, ["system"]) === PROVIDER_PATIENT_ID_SYSTEM,
  );
  return index < 0 ? identifiers.length : index;
}

/** The value of each field as it goes into the block, and where it goes. */
function fieldWrites(
  block: MemberBlock,
  fields: MemberFields,
): { value: unknown; targets: FieldWrite[] }[] {
  const payorAt = (...rest: Key[]): FieldWrite => ({
    path: ["coverage", "payor", 0, ...rest],
  });
  return [
    {
      value: fields.family,
      targets: [{ path: ["patient", "name", 0, "family"], ...NAME_OWNER }],
    },
    {
      value: fields.given.split(/\s+/).filter(Boolean),
      targets: [{ path: ["patient", "name", 0, "given"], ...NAME_OWNER }],
    },
    { value: fields.birthDate, targets: [{ path: ["patient", "birthDate"] }] },
    { value: fields.gender, targets: [{ path: ["patient", "gender"] }] },
    {
      value: fields.providerPatientId,
      targets: [
        {
          path: [
            "patient",
            "identifier",
            providerIdentifierIndex(block),
            "value",
          ],
          ownerLength: 3,
          defaults: { type: MB_TYPE, system: PROVIDER_PATIENT_ID_SYSTEM },
        },
      ],
    },
    {
      value: fields.memberId,
      targets: [{ path: ["coverage", "subscriberId"] }],
    },
    {
      value: fields.payor.identifier?.system,
      targets: [payorAt("identifier", "system")],
    },
    {
      value: fields.payor.identifier?.value,
      targets: [payorAt("identifier", "value")],
    },
    { value: fields.payor.display, targets: [payorAt("display")] },
    { value: fields.practitionerNpi, targets: [npiWrite("performer")] },
    { value: fields.organizationNpi, targets: [npiWrite("organization")] },
    {
      value: fields.attestedOn,
      targets: [
        { path: ["consent", "dateTime"] },
        { path: ["consent", "provision", "period", "start"] },
      ],
    },
  ];
}

/**
 * Writes only the fields that changed, each at its own place, so an edit in
 * the JSON of any other element stays. A cleared field leaves its element out.
 */
export function applyFields(
  block: MemberBlock,
  fields: MemberFields,
): MemberBlock {
  const result = structuredClone(block);
  const before = fieldWrites(block, fieldsFromBlock(block));
  fieldWrites(block, fields).forEach(({ value, targets }, index) => {
    if (JSON.stringify(value) === JSON.stringify(before[index].value)) return;
    for (const target of targets) {
      write(result as unknown as Node, target, value);
    }
  });
  return result;
}

const EMPTY_BLOCK: MemberBlock = {
  patient: { resourceType: "Patient" },
  coverage: {
    resourceType: "Coverage",
    status: "draft",
    type: {
      coding: [
        {
          system: "http://terminology.hl7.org/CodeSystem/v3-ActCode",
          code: "HIP",
          display: "health insurance plan policy",
        },
      ],
    },
    relationship: {
      coding: [
        {
          system:
            "http://terminology.hl7.org/CodeSystem/subscriber-relationship",
          code: "self",
        },
      ],
    },
  } as Coverage,
  consent: {
    resourceType: "Consent",
    status: "active",
    scope: {
      coding: [
        {
          system: "http://terminology.hl7.org/CodeSystem/consentscope",
          code: "patient-privacy",
        },
      ],
    },
    category: [
      {
        coding: [
          {
            system: "http://terminology.hl7.org/CodeSystem/v3-ActCode",
            code: "IDSCL",
            display: "Information Disclosure",
          },
        ],
      },
      {
        coding: [
          {
            system: "http://loinc.org",
            code: "64292-6",
            display: "Release of information consent",
          },
        ],
      },
    ],
    policy: [{ uri: ATTESTATION_POLICY }],
    provision: { type: "permit" },
  },
};

export function buildMemberBlock(fields: MemberFields): MemberBlock {
  return applyFields(EMPTY_BLOCK, fields);
}

function text(root: Node, path: Key[]): string {
  const value = getAt(root, path);
  return typeof value === "string" ? value : "";
}

/** The payor with only the three string values that the form shows. */
function payorFields(stored: unknown): Reference {
  const node = stored as Node;
  const system = text(node, ["identifier", "system"]) || undefined;
  const value = text(node, ["identifier", "value"]) || undefined;
  const display = text(node, ["display"]) || undefined;
  return {
    ...(system || value ? { identifier: { system, value } } : {}),
    ...(display ? { display } : {}),
  };
}

/** Reads every position as untyped JSON, as the JSON editor can store any value. */
export function fieldsFromBlock(block: MemberBlock): MemberFields {
  const root = block as unknown as Node;
  const given = getAt(root, ["patient", "name", 0, "given"]);
  const payor = payorFields(getAt(root, ["coverage", "payor", 0]));
  return {
    family: text(root, ["patient", "name", 0, "family"]),
    given: Array.isArray(given)
      ? given.filter((entry) => typeof entry === "string").join(" ")
      : "",
    birthDate: text(root, ["patient", "birthDate"]),
    gender: text(root, ["patient", "gender"]),
    providerPatientId: text(root, [
      "patient",
      "identifier",
      providerIdentifierIndex(block),
      "value",
    ]),
    memberId: text(root, ["coverage", "subscriberId"]),
    payor,
    practitionerNpi: text(root, [
      "consent",
      "performer",
      0,
      "identifier",
      "value",
    ]),
    organizationNpi: text(root, [
      "consent",
      "organization",
      0,
      "identifier",
      "value",
    ]),
    attestedOn: text(root, ["consent", "dateTime"]),
  };
}

/**
 * The request of the operation. The ids and the references to the Patient
 * come from the position of the block, so no stored id goes to the target.
 */
export function buildMatchRequest(blocks: MemberBlock[]): Parameters {
  return {
    resourceType: "Parameters",
    meta: { profile: [REQUEST_PROFILE] },
    parameter: blocks.map((block, index) => {
      const n = index + 1;
      const patientId = `req-patient-${n}`;
      const patientRef = { reference: `Patient/${patientId}` };
      return {
        name: "MemberBundle",
        part: [
          {
            name: "MemberPatient",
            resource: { ...block.patient, id: patientId },
          },
          {
            name: "CoverageToMatch",
            resource: {
              ...block.coverage,
              id: `req-coverage-${n}`,
              subscriber: patientRef,
              beneficiary: patientRef,
            },
          },
          {
            name: "Consent",
            resource: {
              ...block.consent,
              id: `req-attestation-${n}`,
              patient: patientRef,
            },
          },
        ],
      };
    }),
  };
}

/**
 * The payor of the request. It has the identifier of the read Organization, else
 * the stored payor identifier, else only the stored reference or display as text.
 */
export function payorReference(
  coverage: Coverage,
  organization?: Organization,
): Reference {
  const identifier = organization?.identifier?.[0];
  if (identifier?.value) {
    return {
      identifier: { system: identifier.system, value: identifier.value },
      display: organization?.name,
    };
  }
  const stored = coverage.payor?.[0];
  if (stored?.identifier?.value) {
    return {
      identifier: {
        system: stored.identifier.system,
        value: stored.identifier.value,
      },
      display: stored.display,
    };
  }
  return { display: stored?.reference ?? stored?.display };
}

/** A block from the fields of a stored Patient and Coverage; it copies nothing else of them. */
export function blockFromServer(
  patient: Patient,
  coverage: Coverage,
  attestation: Pick<
    MemberFields,
    "practitionerNpi" | "organizationNpi" | "attestedOn"
  >,
  payorOrganization?: Organization,
): MemberBlock {
  const name = patient.name?.[0];
  return buildMemberBlock({
    family: name?.family ?? "",
    given: name?.given?.join(" ") ?? "",
    birthDate: patient.birthDate ?? "",
    gender: patient.gender ?? "",
    providerPatientId: patient.id ?? "",
    memberId: coverage.subscriberId ?? coverage.identifier?.[0]?.value ?? "",
    payor: payorReference(coverage, payorOrganization),
    ...attestation,
  });
}

export function groupBucket(group: Group): GroupBucket {
  for (const profile of group.meta?.profile ?? []) {
    const bucket = PROFILE_BUCKETS.get(profile.split("|")[0]);
    if (bucket) return bucket;
  }
  for (const coding of group.code?.coding ?? []) {
    if (coding.system !== RESULT_CODE_SYSTEM) continue;
    const bucket = CODE_BUCKETS.get(coding.code ?? "");
    if (bucket) return bucket;
  }
  return "unknown";
}

export function isMemberBlock(value: unknown): value is MemberBlock {
  const block = value as Partial<MemberBlock> | null;
  return (
    typeof block === "object" &&
    block !== null &&
    typeof block.patient === "object" &&
    typeof block.coverage === "object" &&
    typeof block.consent === "object"
  );
}

/** The count of empty fields among the 12 fields of the member form. */
export function emptyFieldCount(block: MemberBlock): number {
  const { payor, ...text } = fieldsFromBlock(block);
  return [
    ...Object.values(text),
    payor.identifier?.system,
    payor.identifier?.value,
    payor.display,
  ].filter((value) => !value).length;
}

export interface MissingElement {
  part: "MemberPatient" | "CoverageToMatch" | "Consent";
  /** The element path, for example `Patient.birthDate`. */
  path: string;
  profile: string;
  message: string;
}

const HREX_PATIENT = "HRex Patient Demographics";
const HREX_COVERAGE = "HRex Coverage";
const TREATMENT_ATTESTATION = "Provider Treatment Attestation";
const BIRTH_SEX_URL =
  "http://hl7.org/fhir/us/core/StructureDefinition/us-core-birthsex";
const IDENTIFIER_TYPE_SYSTEM = "http://terminology.hl7.org/CodeSystem/v2-0203";

/** True when a value holds any text, number, or flag at any depth. */
function hasContent(value: unknown): boolean {
  if (typeof value === "string") return value.trim() !== "";
  if (typeof value === "number" || typeof value === "boolean") return true;
  if (Array.isArray(value)) return value.some(hasContent);
  if (typeof value === "object" && value !== null) {
    return Object.values(value).some(hasContent);
  }
  return false;
}

function entries(value: unknown): Node[] {
  return Array.isArray(value)
    ? value.filter(
        (entry): entry is Node => typeof entry === "object" && entry !== null,
      )
    : [];
}

/**
 * The elements that the IG profiles of the request require and the block
 * lacks. It reads the block as untyped JSON, because the JSON editor can store
 * any value, and some rules have a second way to pass that no form field shows.
 * It checks only these elements and is not a validator.
 */
export function missingElements(block: MemberBlock): MissingElement[] {
  const root = block as unknown as Node;
  const found: MissingElement[] = [];
  const miss = (
    part: MissingElement["part"],
    path: string,
    profile: string,
    alternative?: string,
  ) =>
    found.push({
      part,
      path,
      profile,
      message: `${path} is missing. The ${profile} profile requires it${alternative ? `, or ${alternative}` : ""}.`,
    });

  // A name that holds only a use is no name
  const names = entries(getAt(root, ["patient", "name"])).filter((name) =>
    hasContent({ ...name, use: undefined }),
  );
  if (names.length === 0) {
    miss("MemberPatient", "Patient.name", HREX_PATIENT);
  } else {
    if (names.some((name) => !hasContent(name.family))) {
      miss("MemberPatient", "Patient.name.family", HREX_PATIENT);
    }
    if (names.some((name) => !hasContent(name.given))) {
      miss("MemberPatient", "Patient.name.given", HREX_PATIENT);
    }
  }
  if (!hasContent(getAt(root, ["patient", "birthDate"]))) {
    miss("MemberPatient", "Patient.birthDate", HREX_PATIENT);
  }
  const hasBirthSex = entries(getAt(root, ["patient", "extension"])).some(
    (extension) => extension.url === BIRTH_SEX_URL,
  );
  if (!hasContent(getAt(root, ["patient", "gender"])) && !hasBirthSex) {
    miss(
      "MemberPatient",
      "Patient.gender",
      HREX_PATIENT,
      "the us-core-birthsex extension",
    );
  }
  if (!entries(getAt(root, ["coverage", "payor"])).some(hasContent)) {
    miss("CoverageToMatch", "Coverage.payor", HREX_COVERAGE);
  }
  const hasMemberIdentifier = entries(
    getAt(root, ["coverage", "identifier"]),
  ).some((identifier) =>
    entries(getAt(identifier, ["type", "coding"])).some(
      (coding) =>
        coding.system === IDENTIFIER_TYPE_SYSTEM && coding.code === "MB",
    ),
  );
  if (
    !hasContent(getAt(root, ["coverage", "subscriberId"])) &&
    !hasMemberIdentifier
  ) {
    miss(
      "CoverageToMatch",
      "Coverage.subscriberId",
      HREX_COVERAGE,
      "a Coverage.identifier of type MB",
    );
  }
  if (!entries(getAt(root, ["consent", "performer"])).some(hasContent)) {
    miss("Consent", "Consent.performer", TREATMENT_ATTESTATION);
  }
  if (!hasContent(getAt(root, ["consent", "dateTime"]))) {
    miss("Consent", "Consent.dateTime", TREATMENT_ATTESTATION);
  }
  return found;
}

/** The one line that names the count of missing required elements. */
export function missingCountText(count: number): string {
  return `${count} required ${count === 1 ? "element" : "elements"} missing`;
}

export function emptyCountText(count: number): string {
  return `${count} empty ${count === 1 ? "field" : "fields"}`;
}

export function memberLabel(block: MemberBlock): string {
  const { family, given } = fieldsFromBlock(block);
  return [given, family].filter(Boolean).join(" ") || "(no name)";
}

export function requestSummary(blocks: MemberBlock[]): string {
  const names = blocks.map(
    (block) => fieldsFromBlock(block).family || "(no name)",
  );
  return `${blocks.length} ${blocks.length === 1 ? "member" : "members"}: ${names.join(", ")}`;
}
