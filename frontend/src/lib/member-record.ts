import type {
  CodeableConcept,
  Coding,
  Consent,
  Coverage,
  ExplanationOfBenefit,
  ExplanationOfBenefitItem,
  ExplanationOfBenefitItemAdjudication,
  Extension,
  Organization,
  Provenance,
  Reference,
} from "fhir/r4";
import {
  formatClinicalDate,
  formatCodeableConcept,
} from "./clinical-formatters";

const IG = "http://hl7.org/fhir/us/davinci-pdex";
const STRUCTURE = `${IG}/StructureDefinition`;
const PAS = "http://hl7.org/fhir/us/davinci-pas/StructureDefinition";
const ACT_CODE = "http://terminology.hl7.org/CodeSystem/v3-ActCode";
export const PURPOSE_SYSTEM = `${IG}/CodeSystem/pdex-consent-api-purpose`;
const DISCRIMINATOR_SYSTEM = `${IG}/CodeSystem/PDexAdjudicationDiscriminator`;
const REVIEW_ACTION = `${STRUCTURE}/extension-reviewAction`;
const REVIEW_ACTION_CODE = `${STRUCTURE}/extension-reviewActionCode`;
const SOURCE_FROM = `${STRUCTURE}/ProvenanceSourceFrom`;

export const PROVIDER_CONSENT_PROFILE = `${STRUCTURE}/pdex-provider-consent`;

export interface RecordSource {
  role: string;
  who?: Reference;
  recorded?: string;
  format?: string;
  provenance: Provenance;
}

/** The type and the id of a relative or absolute reference. A version part is dropped. */
export function referenceParts(
  reference: string | undefined,
): { type: string; id: string } | undefined {
  const [path] = (reference ?? "").split("/_history/");
  const [id, type] = path.split("/").reverse();
  return type && id ? { type, id } : undefined;
}

/** True for `Type/id`, with an optional `/_history/<n>`. */
export function isRelativeReference(reference: string): boolean {
  return /^[A-Za-z]+\/[^/:#?]+(\/_history\/[^/]+)?$/.test(reference);
}

/** The first payor that is an Organization, by a relative or an http(s) reference. */
export function organizationPayor(coverage: Coverage): Reference | undefined {
  return (coverage.payor ?? []).find(
    (payor) =>
      payor.reference !== undefined &&
      (isRelativeReference(payor.reference) ||
        /^https?:\/\//.test(payor.reference)) &&
      referenceParts(payor.reference)?.type === "Organization",
  );
}

/** Each payer Organization of the Coverage records one time. Plans of active Coverage records come first. */
export function planOptions(coverages: Coverage[]): Reference[] {
  const active = coverages.filter((coverage) => coverage.status === "active");
  const rest = coverages.filter((coverage) => coverage.status !== "active");
  const plans = new Map<string, Reference>();
  for (const coverage of [...active, ...rest]) {
    const plan = organizationPayor(coverage);
    if (plan?.reference && !plans.has(plan.reference)) {
      plans.set(plan.reference, plan);
    }
  }
  return [...plans.values()];
}

export function selectedPlan(
  plans: Reference[],
  wanted: string | undefined,
): Reference | undefined {
  return plans.find((plan) => plan.reference === wanted) ?? plans[0];
}

/** The subscriber id of a Coverage of the plan. An active Coverage with a value wins. */
export function planMemberId(
  coverages: Coverage[],
  plan: Reference | undefined,
): string | undefined {
  if (!plan) return undefined;
  const own = coverages.filter(
    (coverage) =>
      coverage.subscriberId &&
      organizationPayor(coverage)?.reference === plan.reference,
  );
  return (own.find((coverage) => coverage.status === "active") ?? own[0])
    ?.subscriberId;
}

function namesResource(
  reference: string | undefined,
  resource: { resourceType: string; id?: string },
): boolean {
  const parts = referenceParts(reference);
  return parts?.type === resource.resourceType && parts.id === resource.id;
}

function codingText(coding: Coding | undefined): string | undefined {
  return coding?.display || coding?.code;
}

export function sourcesOf(
  resource: { resourceType: string; id?: string },
  provenances: Provenance[],
): RecordSource[] {
  return provenances
    .filter((provenance) =>
      (provenance.target ?? []).some((target) =>
        namesResource(target.reference, resource),
      ),
    )
    .flatMap((provenance) => {
      const format = codingText(
        provenance.entity?.[0]?.extension?.find((e) => e.url === SOURCE_FROM)
          ?.valueCodeableConcept?.coding?.[0],
      );
      return (provenance.agent ?? []).map((agent) => ({
        role: agent.type?.coding?.[0]?.code ?? "",
        who: agent.who,
        recorded: provenance.recorded,
        format,
        provenance,
      }));
    });
}

export interface PriorAuthStatus {
  label: string;
  payerText?: string;
  code?: string;
}

const REVIEW_LABELS: Record<string, string> = {
  A1: "Approved",
  A2: "Partially approved",
  A3: "Denied",
  A4: "Pending",
  A6: "Approved with changes",
  C: "Cancelled",
};

const OUTCOME_LABELS: Record<string, string> = {
  queued: "Pending",
  partial: "In review",
  complete: "Complete",
  error: "Error",
};

export function reviewAction(
  element: { extension?: Extension[] } | undefined,
): { number?: string; code?: Coding } | undefined {
  const action = element?.extension?.find((e) => e.url === REVIEW_ACTION);
  if (!action) return undefined;
  return {
    number: action.extension?.find((e) => e.url === "number")?.valueString,
    code: action.extension?.find((e) => e.url === REVIEW_ACTION_CODE)
      ?.valueCodeableConcept?.coding?.[0],
  };
}

function reviewCodes(
  adjudications: ExplanationOfBenefitItemAdjudication[] | undefined,
): Coding[] {
  return (adjudications ?? [])
    .map((adjudication) => reviewAction(adjudication)?.code)
    .filter((code): code is Coding => !!code?.code);
}

export function reviewActionLabel(code: Coding): string {
  return REVIEW_LABELS[code.code ?? ""] ?? (codingText(code) as string);
}

export function itemDecision(
  item: ExplanationOfBenefitItem,
): string | undefined {
  const [code] = reviewCodes(item.adjudication);
  return code ? reviewActionLabel(code) : undefined;
}

export function itemDecisionCode(
  item: ExplanationOfBenefitItem,
): string | undefined {
  return reviewCodes(item.adjudication)[0]?.code;
}

/** The label, then the raw code in brackets. An equal code is not shown again. */
export function withCode(
  label: string | undefined,
  code: string | undefined,
): string {
  if (!label) return "";
  return code && code !== label ? `${label} (${code})` : label;
}

/** The text of a concept, then the code of its first coding in brackets. */
export function codedText(concept?: CodeableConcept): string {
  const code = concept?.coding?.[0]?.code;
  return withCode(formatCodeableConcept(concept) || code, code);
}

function labelOfCode(code: Coding): PriorAuthStatus {
  return {
    label: reviewActionLabel(code),
    payerText: codingText(code),
    code: code.code,
  };
}

/** The review code at the request, else the code that all items share. */
function decidedCode(eob: ExplanationOfBenefit): Coding | undefined {
  const [requestCode] = reviewCodes(eob.adjudication);
  if (requestCode) return requestCode;

  const items = eob.item ?? [];
  const [first] = items.flatMap((item) => reviewCodes(item.adjudication));
  const sharesCode =
    items.every((item) => reviewCodes(item.adjudication).length > 0) &&
    items.every((item) =>
      reviewCodes(item.adjudication).every((code) => code.code === first.code),
    );
  return first && sharesCode ? first : undefined;
}

export function reviewCodeOf(eob: ExplanationOfBenefit): string | undefined {
  return decidedCode(eob)?.code;
}

export function priorAuthStatus(eob: ExplanationOfBenefit): PriorAuthStatus {
  if (eob.status === "cancelled")
    return { label: "Cancelled", code: eob.status };
  if (eob.status === "entered-in-error")
    return { label: "Entered in error", code: eob.status };
  if (eob.status === "draft") return { label: "Draft", code: eob.status };

  const decided = decidedCode(eob);
  if (decided) return labelOfCode(decided);

  const hasItemCodes = (eob.item ?? []).some(
    (item) => reviewCodes(item.adjudication).length > 0,
  );
  if (hasItemCodes) return { label: "Decided by item" };

  return {
    label: OUTCOME_LABELS[eob.outcome] ?? eob.outcome,
    code: eob.outcome,
  };
}

export const NOT_PROVIDED = "Not provided";

export function formatPeriod(period?: { start?: string; end?: string }) {
  if (period?.start && period.end) {
    return `${formatClinicalDate(period.start)} to ${formatClinicalDate(period.end)}`;
  }
  if (period?.start) return `from ${formatClinicalDate(period.start)}`;
  if (period?.end) return `until ${formatClinicalDate(period.end)}`;
  return undefined;
}

export function decisionDate(eob: ExplanationOfBenefit): string | undefined {
  const issued = eob.item
    ?.flatMap((item) => item.extension ?? [])
    .find((e) => e.url === `${PAS}/extension-itemPreAuthIssueDate`)?.valueDate;
  if (issued) return issued;
  return [
    ...(eob.adjudication ?? []),
    ...(eob.item ?? []).flatMap((item) => item.adjudication ?? []),
  ]
    .flatMap((adjudication) => adjudication.extension ?? [])
    .find((e) => e.url === `${STRUCTURE}/base-ext-when-adjudicated`)
    ?.valueDateTime;
}

export function validityPeriod(eob: ExplanationOfBenefit) {
  return (
    eob.preAuthRefPeriod?.[0] ??
    eob.item
      ?.flatMap((item) => item.extension ?? [])
      .find((e) => e.url === `${PAS}/extension-itemPreAuthPeriod`)?.valuePeriod
  );
}

export function authorizationNumber(
  eob: ExplanationOfBenefit,
): string | undefined {
  return [
    ...(eob.adjudication ?? []),
    ...(eob.item ?? []).flatMap((item) => item.adjudication ?? []),
  ]
    .map((adjudication) => reviewAction(adjudication)?.number)
    .find(Boolean);
}

export function coveragePlanName(coverage: Coverage): string | undefined {
  const plan = coverage.class?.find((entry) =>
    entry.type?.coding?.some((coding) => coding.code === "plan"),
  );
  return (
    plan?.name ||
    plan?.value ||
    formatCodeableConcept(coverage.type) ||
    undefined
  );
}

function inSlice(
  adjudication: ExplanationOfBenefitItemAdjudication,
  slice: string,
): boolean {
  return (
    adjudication.category?.coding?.some(
      (c) => c.system === DISCRIMINATOR_SYSTEM && c.code === slice,
    ) ?? false
  );
}

export function adjudicationValue(
  adjudications: ExplanationOfBenefitItemAdjudication[] | undefined,
  slice: "allowedunits" | "consumedunits",
): number | undefined {
  return adjudications?.find((a) => inSlice(a, slice))?.value;
}

export function denialReasons(
  adjudications: ExplanationOfBenefitItemAdjudication[] | undefined,
): CodeableConcept[] {
  return (adjudications ?? [])
    .filter((a) => inSlice(a, "denialreason"))
    .flatMap((a) => (a.reason ? [a.reason] : []));
}

export function isProviderAccessConsent(consent: Consent): boolean {
  const hasPurposeCategory = consent.category?.some((category) =>
    category.coding?.some(
      (c) => c.system === PURPOSE_SYSTEM && c.code === "provider-access",
    ),
  );
  return consent.status === "active" && hasPurposeCategory === true;
}

export interface SharingState {
  sharing: boolean;
  since?: string;
  history: Consent[];
}

function instant(value: string | undefined): number {
  const time = Date.parse(value ?? "");
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

const NO_OFFSET_TIME = /^\d{4}-\d{2}-\d{2}T[\d:.]+$/;

/** Date.parse reads a time with no offset as local time. FHIR and the server read it as UTC. */
function utcInstant(value: string | undefined): number {
  return instant(value && NO_OFFSET_TIME.test(value) ? `${value}Z` : value);
}

/** The first instant after a period end. An end with less precision includes its whole day, month or year. NaN when unreadable. */
function endBound(end: string): number {
  const [, year, month, day] =
    /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(end) ?? [];
  if (!year) {
    const time = utcInstant(end);
    return time === Number.NEGATIVE_INFINITY ? Number.NaN : time + 1;
  }
  const bound = day
    ? Date.UTC(+year, +month - 1, +day + 1)
    : month
      ? Date.UTC(+year, +month, 1)
      : Date.UTC(+year + 1, 0, 1);
  return bound;
}

function decidesAt(consent: Consent, now: Date): boolean {
  const provision = consent.provision;
  const type = provision?.type;
  if (type !== "permit" && type !== "deny") return false;
  const start = provision?.period?.start;
  if (type === "permit" && !(utcInstant(start) > Number.NEGATIVE_INFINITY)) {
    return false;
  }
  if (utcInstant(start) > now.getTime()) return false;
  const end = provision?.period?.end;
  return !end || !(endBound(end) <= now.getTime());
}

export function sharingState(
  consents: Consent[],
  plan: OrganizationTarget,
  now: Date = new Date(),
): SharingState {
  const history = consents
    .filter(isProviderAccessConsent)
    .filter((consent) =>
      (consent.organization ?? []).some((organization) =>
        namesOrganization(organization, plan),
      ),
    )
    .sort(
      (a, b) =>
        utcInstant(b.provision?.period?.start) -
          utcInstant(a.provision?.period?.start) ||
        instant(b.meta?.lastUpdated) - instant(a.meta?.lastUpdated) ||
        Number(b.provision?.type === "deny") -
          Number(a.provision?.type === "deny"),
    );
  const deciding = history.find((consent) => decidesAt(consent, now));
  return {
    sharing: deciding?.provision?.type !== "deny",
    since: deciding?.provision?.period?.start,
    history,
  };
}

export function buildProviderConsent(
  memberId: string,
  payer: Reference,
  type: "deny" | "permit",
  now: Date,
): Consent {
  const member = { reference: `Patient/${memberId}` };
  return {
    resourceType: "Consent",
    meta: { profile: [PROVIDER_CONSENT_PROFILE] },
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
      { coding: [{ system: ACT_CODE, code: "IDSCL" }] },
      { coding: [{ system: PURPOSE_SYSTEM, code: "provider-access" }] },
    ],
    patient: member,
    performer: [member],
    organization: [payer],
    policyRule: {
      coding: [
        {
          system: "http://terminology.hl7.org/CodeSystem/consentpolicycodes",
          code: "cric",
          display: "Common Rule Informed Consent",
        },
      ],
    },
    provision: {
      type,
      period: { start: now.toISOString() },
      actor: [
        {
          role: {
            coding: [
              {
                system:
                  "http://terminology.hl7.org/CodeSystem/provenance-participant-type",
                code: "performer",
              },
            ],
          },
          reference: payer,
        },
      ],
      action: [
        {
          coding: [
            {
              system: "http://terminology.hl7.org/CodeSystem/consentaction",
              code: "disclose",
            },
          ],
          extension: [
            {
              url: `${STRUCTURE}/pdex-provider-access-use-case`,
              valueBoolean: true,
            },
          ],
        },
      ],
    },
  };
}

export type DataScope = "regular" | "sensitive";

const HREX_CONSENT =
  "http://hl7.org/fhir/us/davinci-hrex/StructureDefinition-hrex-consent.html";
const PARTICIPANT_TYPE =
  "http://terminology.hl7.org/CodeSystem/provenance-participant-type";
const PARTICIPATION_TYPE =
  "http://terminology.hl7.org/CodeSystem/v3-ParticipationType";

export function isPayerToPayerConsent(consent: Consent): boolean {
  return (
    consent.status === "active" &&
    (consent.category ?? []).some((category) =>
      category.coding?.some(
        (c) => c.system === PURPOSE_SYSTEM && c.code === "payer-to-payer",
      ),
    )
  );
}

/** The local calendar date as YYYY-MM-DD, the value format of a date input. */
export function localDateString(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Reference, first identifier with a system and a value, and name of the Organization. */
export function payerActorReference(organization: Organization): Reference {
  const identifier = organization.identifier?.find(
    (entry) => entry.system && entry.value,
  );
  return {
    reference: `Organization/${organization.id}`,
    ...(identifier && { identifier }),
    ...(organization.name && { display: organization.name }),
  };
}

function actorOf(
  roleSystem: string,
  roleCode: string,
  organization: Organization,
) {
  return {
    role: { coding: [{ system: roleSystem, code: roleCode }] },
    reference: payerActorReference(organization),
  };
}

export function buildPayerToPayerConsent(input: {
  memberId: string;
  priorPayer: Organization;
  currentPayer: Organization;
  scope: DataScope;
  end: string;
  now: Date;
  sourceId: string;
}): Consent {
  const member = { reference: `Patient/${input.memberId}` };
  return {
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
      { coding: [{ system: ACT_CODE, code: "IDSCL" }] },
      { coding: [{ system: PURPOSE_SYSTEM, code: "payer-to-payer" }] },
    ],
    patient: member,
    performer: [member],
    sourceReference: {
      identifier: {
        system: "urn:ietf:rfc:3986",
        value: `urn:uuid:${input.sourceId}`,
      },
      display: "Opt-in recorded on the patient page",
    },
    policy: [{ uri: `${HREX_CONSENT}#${input.scope}` }],
    provision: {
      type: "permit",
      period: { start: input.now.toISOString(), end: input.end },
      actor: [
        actorOf(PARTICIPANT_TYPE, "performer", input.priorPayer),
        actorOf(PARTICIPATION_TYPE, "IRCP", input.currentPayer),
      ],
      action: [
        {
          coding: [
            {
              system: "http://terminology.hl7.org/CodeSystem/consentaction",
              code: "disclose",
            },
          ],
        },
      ],
    },
  };
}

/** A copy with provision.period.end set to now. Each other element stays. */
export function endPayerToPayer(consent: Consent, now: Date): Consent {
  return {
    ...consent,
    provision: {
      ...consent.provision,
      period: { ...consent.provision?.period, end: now.toISOString() },
    },
  };
}

/** The actor references that have the role coding. */
export function actorsOf(
  consent: Consent,
  system: string,
  code: string,
): Reference[] {
  return (consent.provision?.actor ?? [])
    .filter((actor) =>
      actor.role?.coding?.some((c) => c.system === system && c.code === code),
    )
    .flatMap((actor) => (actor.reference ? [actor.reference] : []));
}

export const performerActorsOf = (consent: Consent) =>
  actorsOf(consent, PARTICIPANT_TYPE, "performer");

export const recipientActorsOf = (consent: Consent) =>
  actorsOf(consent, PARTICIPATION_TYPE, "IRCP");

export interface OrganizationTarget {
  reference?: string;
  organization?: Organization;
  /** Base URL of the target server. A full URL below it counts as a relative reference. */
  serverUrl?: string;
}

/** The part after `<serverUrl>/` when the reference is a URL of the target server, else the reference as it is. */
function relativeToServer(reference: string, serverUrl?: string): string {
  let base: string | undefined;
  try {
    // The server URL can be a path such as "/fhir"; the server sees it as an absolute URL
    base = serverUrl
      ? new URL(serverUrl, window.location.origin).href.replace(/\/+$/, "")
      : undefined;
  } catch {
    base = undefined;
  }
  return base && reference.startsWith(`${base}/`)
    ? reference.slice(base.length + 1)
    : reference;
}

/** True when the reference names the Organization by equal text, by type and id of a resource of the target server, or by an equal identifier. A full URL of another server does not match by type and id. */
export function namesOrganization(
  reference: Reference | undefined,
  target: OrganizationTarget,
): boolean {
  const text = reference?.reference;
  const wanted = target.reference;
  if (text && wanted) {
    if (text === wanted) return true;
    const relativeText = relativeToServer(text, target.serverUrl);
    const relativeWanted = relativeToServer(wanted, target.serverUrl);
    const actual = referenceParts(relativeText);
    const expected = referenceParts(relativeWanted);
    if (
      isRelativeReference(relativeText) &&
      isRelativeReference(relativeWanted) &&
      actual?.type === expected?.type &&
      actual?.id === expected?.id
    ) {
      return true;
    }
  }
  const identifier = reference?.identifier;
  return (
    !!identifier?.value &&
    (target.organization?.identifier ?? []).some(
      (entry) =>
        entry.system === identifier.system && entry.value === identifier.value,
    )
  );
}

/** The payer-to-payer Consent that is on at now, with a performer actor that names the prior payer and an IRCP actor that names the current payer. The newest by period.start when more than one exists. */
export function activePayerToPayerConsent(
  consents: Consent[],
  priorPayer: OrganizationTarget,
  currentPayer: OrganizationTarget,
  now: Date,
): Consent | undefined {
  return consents
    .filter(isPayerToPayerConsent)
    .filter((consent) => payerToPayerState(consent, now).on)
    .filter((consent) =>
      performerActorsOf(consent).some((actor) =>
        namesOrganization(actor, priorPayer),
      ),
    )
    .filter((consent) =>
      recipientActorsOf(consent).some((actor) =>
        namesOrganization(actor, currentPayer),
      ),
    )
    .sort(
      (a, b) =>
        instant(b.provision?.period?.start) -
        instant(a.provision?.period?.start),
    )[0];
}

/** A date end is over after that local day. An end with a time is over at that time. */
function periodEnded(end: string | undefined, now: Date): boolean {
  if (!end) return false;
  if (end.length === 10) return localDateString(now) > end;
  return now.getTime() >= instant(end);
}

export function payerToPayerState(
  consent: Consent | undefined,
  now: Date,
): { on: boolean; until?: string; scope?: DataScope } {
  const period = consent?.provision?.period;
  const until = period?.end;
  const policyCode = consent?.policy?.[0]?.uri?.split("#")[1];
  const scope =
    policyCode === "regular" || policyCode === "sensitive"
      ? policyCode
      : undefined;
  const on =
    !!consent &&
    consent.status === "active" &&
    consent.provision?.type === "permit" &&
    instant(period?.start) <= now.getTime() &&
    !periodEnded(until, now);
  return { on, until, scope };
}
