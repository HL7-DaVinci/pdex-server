import type {
  Consent,
  Coverage,
  ExplanationOfBenefit,
  ExplanationOfBenefitItemAdjudication,
  Extension,
  Organization,
  Provenance,
  Reference,
} from "fhir/r4";
import { describe, expect, it, vi } from "vitest";
import {
  activePayerToPayerConsent,
  adjudicationValue,
  authorizationNumber,
  buildPayerToPayerConsent,
  buildProviderConsent,
  codedText,
  coveragePlanName,
  decisionDate,
  denialReasons,
  endPayerToPayer,
  formatPeriod,
  isPayerToPayerConsent,
  isProviderAccessConsent,
  itemDecision,
  itemDecisionCode,
  localDateString,
  namesOrganization,
  organizationPayor,
  PROVIDER_CONSENT_PROFILE,
  payerToPayerState,
  planMemberId,
  planOptions,
  priorAuthStatus,
  reviewCodeOf,
  selectedPlan,
  sharingState,
  sourcesOf,
  validityPeriod,
} from "./member-record";

const IG = "http://hl7.org/fhir/us/davinci-pdex";
const DISCRIMINATOR = `${IG}/CodeSystem/PDexAdjudicationDiscriminator`;
const PURPOSE_SYSTEM = `${IG}/CodeSystem/pdex-consent-api-purpose`;

function provenance(
  targets: string[],
  agents: Provenance["agent"] = [],
  extra: Partial<Provenance> = {},
): Provenance {
  return {
    resourceType: "Provenance",
    target: targets.map((reference) => ({ reference })),
    recorded: "2020-07-10T16:26:23.217+00:00",
    agent: agents,
    ...extra,
  };
}

function agent(code: string, reference: string): Provenance["agent"][number] {
  return {
    type: { coding: [{ code }] },
    who: { reference },
  };
}

describe("sourcesOf", () => {
  const encounter = { resourceType: "Encounter", id: "6" };

  it("matches a target by type and id, with a version or an absolute URL", () => {
    for (const target of [
      "Encounter/6",
      "Encounter/6/_history/2",
      "http://host/fhir/Encounter/6",
    ]) {
      const sources = sourcesOf(encounter, [
        provenance([target], [agent("author", "Organization/1")]),
      ]);
      expect(sources).toHaveLength(1);
    }
  });

  it("does not match another id or another type", () => {
    const provenances = [
      provenance(["Encounter/66"], [agent("author", "Organization/1")]),
      provenance(["Condition/6"], [agent("author", "Organization/1")]),
    ];
    expect(sourcesOf(encounter, provenances)).toEqual([]);
  });

  it("gives one entry for each agent, with role, who, and date", () => {
    const source = provenance(
      ["Encounter/7", "Encounter/6"],
      [
        agent("author", "Organization/1"),
        agent("transmitter", "Organization/2"),
      ],
    );
    const sources = sourcesOf(encounter, [source]);
    expect(sources).toEqual([
      {
        role: "author",
        who: { reference: "Organization/1" },
        recorded: "2020-07-10T16:26:23.217+00:00",
        format: undefined,
        provenance: source,
      },
      {
        role: "transmitter",
        who: { reference: "Organization/2" },
        recorded: "2020-07-10T16:26:23.217+00:00",
        format: undefined,
        provenance: source,
      },
    ]);
  });

  it("takes the format from the extension of the first entity", () => {
    const extension: Extension = {
      url: `${IG}/StructureDefinition/ProvenanceSourceFrom`,
      valueCodeableConcept: {
        coding: [{ code: "hl7ccda", display: "HL7 C-CDA" }],
      },
    };
    const [source] = sourcesOf(encounter, [
      provenance(["Encounter/6"], [agent("author", "Organization/1")], {
        entity: [
          { role: "source", what: { display: "x" }, extension: [extension] },
        ],
      }),
    ]);
    expect(source.format).toBe("HL7 C-CDA");
  });

  it("does not fail on a Provenance with no target or no agent", () => {
    const noTarget = { ...provenance([]), target: undefined } as unknown;
    const noAgent = {
      ...provenance(["Encounter/6"]),
      agent: undefined,
    } as unknown;
    expect(sourcesOf(encounter, [noTarget as Provenance])).toEqual([]);
    expect(sourcesOf(encounter, [noAgent as Provenance])).toEqual([]);
  });
});

function reviewExtension(
  code: string,
  display?: string,
  number = "AUTH1",
): Extension {
  return {
    url: `${IG}/StructureDefinition/extension-reviewAction`,
    extension: [
      { url: "number", valueString: number },
      {
        url: `${IG}/StructureDefinition/extension-reviewActionCode`,
        valueCodeableConcept: {
          coding: [
            { system: "https://codesystem.x12.org/005010/306", code, display },
          ],
        },
      },
    ],
  };
}

function adjudicationWith(...extension: Extension[]) {
  return [{ category: { text: "submitted" }, extension }];
}

function eob(
  overrides: Partial<ExplanationOfBenefit> = {},
): ExplanationOfBenefit {
  return {
    resourceType: "ExplanationOfBenefit",
    status: "active",
    use: "preauthorization",
    outcome: "queued",
    ...overrides,
  } as ExplanationOfBenefit;
}

function itemWith(code?: string) {
  return {
    sequence: 1,
    adjudication: code ? adjudicationWith(reviewExtension(code)) : undefined,
  } as NonNullable<ExplanationOfBenefit["item"]>[number];
}

describe("priorAuthStatus", () => {
  it.each([
    ["cancelled", "Cancelled"],
    ["entered-in-error", "Entered in error"],
    ["draft", "Draft"],
  ] as const)(
    "gives status %s the label %s, before any code",
    (status, label) => {
      const adjudication = adjudicationWith(reviewExtension("A1"));
      expect(priorAuthStatus(eob({ status, adjudication }))).toEqual({
        label,
        code: status,
      });
    },
  );

  it("gives the label, the payer text and the code of a review code", () => {
    const adjudication = adjudicationWith(
      reviewExtension("A3", "Sent by payer"),
    );
    expect(priorAuthStatus(eob({ adjudication }))).toEqual({
      label: "Denied",
      payerText: "Sent by payer",
      code: "A3",
    });
  });

  it("gives the display of a code that is not in the table, else its code", () => {
    expect(
      priorAuthStatus(
        eob({
          adjudication: adjudicationWith(reviewExtension("A9", "On hold")),
        }),
      ).label,
    ).toBe("On hold");
    expect(
      priorAuthStatus(
        eob({ adjudication: adjudicationWith(reviewExtension("A9")) }),
      ).label,
    ).toBe("A9");
  });

  it("gives the label and the code of equal codes at the items", () => {
    expect(
      priorAuthStatus(eob({ item: [itemWith("A1"), itemWith("A1")] })),
    ).toMatchObject({ label: "Approved", code: "A1" });
  });

  it("gives Decided by item for different codes, or for an item with no code", () => {
    for (const other of [itemWith("A4"), itemWith()]) {
      const request = eob({ item: [itemWith("A1"), other] });
      expect(priorAuthStatus(request)).toEqual({ label: "Decided by item" });
      expect(reviewCodeOf(request)).toBeUndefined();
    }
  });

  it("gives priority to the code at the request", () => {
    const result = priorAuthStatus(
      eob({
        adjudication: adjudicationWith(reviewExtension("A3")),
        item: [itemWith("A1")],
      }),
    );
    expect(result.label).toBe("Denied");
  });

  it("gives the outcome when there is no code", () => {
    expect(
      priorAuthStatus(eob({ outcome: "queued", item: [itemWith()] })),
    ).toEqual({ label: "Pending", code: "queued" });
  });
});

function slice(
  code: string,
  extra: Partial<ExplanationOfBenefitItemAdjudication> = {},
): ExplanationOfBenefitItemAdjudication {
  return { category: { coding: [{ system: DISCRIMINATOR, code }] }, ...extra };
}

describe("adjudicationValue and denialReasons", () => {
  const list = [
    {
      category: {
        coding: [{ system: "http://example.org", code: "allowedunits" }],
      },
      value: 99,
    },
    slice("allowedunits", { value: 10 }),
    slice("consumedunits", { value: 3 }),
    slice("denialreason", { reason: { text: "Not covered" } }),
  ];

  it("reads a value by the code of the discriminator", () => {
    expect(adjudicationValue(list, "allowedunits")).toBe(10);
    expect(adjudicationValue(list, "consumedunits")).toBe(3);
  });

  it("does not fail on an adjudication with no category", () => {
    const noCategory = { value: 1 } as ExplanationOfBenefitItemAdjudication;
    expect(adjudicationValue([noCategory], "allowedunits")).toBeUndefined();
    expect(denialReasons([noCategory])).toEqual([]);
  });

  it("reads the reasons of a denial", () => {
    expect(denialReasons(list)).toEqual([{ text: "Not covered" }]);
    expect(denialReasons(undefined)).toEqual([]);
  });
});

vi.hoisted(() => {
  // A zone ahead of UTC shows a time with no offset that is read as local time.
  process.env.TZ = "Pacific/Auckland";
});

function consent(overrides: Partial<Consent> = {}): Consent {
  return {
    resourceType: "Consent",
    status: "active",
    scope: { coding: [{ code: "patient-privacy" }] },
    category: [
      { coding: [{ system: PURPOSE_SYSTEM, code: "provider-access" }] },
    ],
    meta: { profile: [PROVIDER_CONSENT_PROFILE] },
    organization: [{ reference: "Organization/payer-a" }],
    provision: { type: "permit", period: { start: "2024-01-01" } },
    ...overrides,
  };
}

function startingAt(
  type: "deny" | "permit",
  start: string,
  lastUpdated?: string,
) {
  return consent({
    meta: { profile: [PROVIDER_CONSENT_PROFILE], lastUpdated },
    provision: { type, period: { start } },
  });
}

describe("isProviderAccessConsent", () => {
  it("goes by the category, not by the profile", () => {
    expect(isProviderAccessConsent(consent({ meta: undefined }))).toBe(true);
    expect(isProviderAccessConsent(consent({ category: undefined }))).toBe(
      false,
    );
  });
});

describe("sharingState", () => {
  const planA = { reference: "Organization/payer-a" };
  const denyOf = (organization: Consent["organization"]) =>
    consent({
      organization,
      provision: { type: "deny", period: { start: "2025-01-01" } },
    });

  const identifier = { system: "urn:plans", value: "A" };
  const identified = {
    ...planA,
    organization: {
      resourceType: "Organization" as const,
      identifier: [identifier],
    },
  };
  const denyIn = (system: string, code: string) =>
    consent({
      category: [{ coding: [{ system, code }] }],
      provision: { type: "deny", period: { start: "2025-01-01" } },
    });

  it("does not count a deny record of a different category or plan, or with no organization", () => {
    const state = sharingState(
      [
        denyOf([{ reference: "Organization/payer-b" }]),
        denyOf([{ identifier: { ...identifier, system: "urn:other" } }]),
        denyOf(undefined),
        denyIn(PURPOSE_SYSTEM, "payer-to-payer"),
        denyIn("urn:other", "provider-access"),
      ],
      identified,
    );
    expect(state).toEqual({ sharing: true, since: undefined, history: [] });
  });

  it("counts a deny record that names the plan with the full URL of the target server", () => {
    const serverUrl = "http://a.example/fhir";
    const state = sharingState(
      [denyOf([{ reference: `${serverUrl}/Organization/payer-a` }])],
      { ...planA, serverUrl },
    );
    expect(state.sharing).toBe(false);
    expect(state.history).toHaveLength(1);
  });

  it("counts a deny record that names the plan only by its identifier", () => {
    const state = sharingState([denyOf([{ identifier }])], identified);
    expect(state.sharing).toBe(false);
  });

  it("is on when a later permit record follows a deny record", () => {
    const state = sharingState(
      [
        startingAt("deny", "2024-06-11"),
        startingAt("permit", "2025-01-01T10:00:00.000Z"),
      ],
      planA,
    );
    expect(state.sharing).toBe(true);
    expect(state.history.map((c) => c.provision?.type)).toEqual([
      "permit",
      "deny",
    ]);
  });

  it("compares a date and a date and time on the same day as instants", () => {
    const state = sharingState(
      [
        startingAt("deny", "2025-03-05"),
        startingAt("permit", "2025-03-05T09:00:00.000Z"),
      ],
      planA,
    );
    expect(state.sharing).toBe(true);
  });

  it("does not use an inactive record", () => {
    const state = sharingState(
      [
        consent({
          status: "inactive",
          provision: { type: "deny", period: { start: "2030-01-01" } },
        }),
      ],
      planA,
    );
    expect(state).toEqual({ sharing: true, since: undefined, history: [] });
  });

  describe("rule of the server", () => {
    const now = new Date("2026-06-01T12:00:00Z");
    const withPeriod = (
      type: "deny" | "permit" | undefined,
      period: { start?: string; end?: string },
      lastUpdated?: string,
    ) =>
      consent({
        meta: { profile: [PROVIDER_CONSENT_PROFILE], lastUpdated },
        provision: { type, period },
      });

    it("does not let a Consent with no type decide, and keeps it in the history", () => {
      const noType = withPeriod(undefined, { start: "2026-05-01" });
      const state = sharingState(
        [startingAt("deny", "2026-01-01"), noType],
        planA,
        now,
      );
      expect(state.sharing).toBe(false);
      expect(state.since).toBe("2026-01-01");
      expect(state.history).toHaveLength(2);
      expect(state.history[0]).toBe(noType);
    });

    it("does not let a permit with no start decide", () => {
      const state = sharingState(
        [
          withPeriod("deny", {}),
          withPeriod("permit", {}, "2026-01-01T00:00:00Z"),
        ],
        planA,
        now,
      );
      expect(state.sharing).toBe(false);
    });

    it("lets a deny with no start or an unreadable start decide as the oldest", () => {
      expect(sharingState([withPeriod("deny", {})], planA, now).sharing).toBe(
        false,
      );
      expect(
        sharingState([withPeriod("deny", { start: "not a date" })], planA, now)
          .sharing,
      ).toBe(false);
      expect(
        sharingState(
          [withPeriod("deny", {}), startingAt("permit", "2026-01-01")],
          planA,
          now,
        ).sharing,
      ).toBe(true);
    });

    it("reads a start with a time and no offset as UTC", () => {
      const state = sharingState(
        [
          startingAt("permit", "2026-03-01T10:00:00Z"),
          startingAt("deny", "2026-03-01T10:00:01"),
        ],
        planA,
        now,
      );
      expect(state.sharing).toBe(false);
      const zone = sharingState(
        [
          startingAt("permit", "2026-03-01T10:00:00+14:00"),
          startingAt("deny", "2026-03-01T00:00:00"),
        ],
        planA,
        now,
      );
      expect(zone.sharing).toBe(false);
    });

    it("reads a start with no offset as UTC, not as local time", () => {
      expect(
        sharingState([startingAt("deny", "2026-06-01T13:00:00")], planA, now)
          .sharing,
      ).toBe(true);
    });

    it("does not let a Consent that has not started decide", () => {
      const state = sharingState(
        [startingAt("deny", "2026-01-01"), startingAt("permit", "2030-01-01")],
        planA,
        now,
      );
      expect(state.sharing).toBe(false);
      expect(state.history).toHaveLength(2);
      expect(
        sharingState([startingAt("deny", "2026-06-01T12:00:01")], planA, now)
          .sharing,
      ).toBe(true);
      expect(
        sharingState([startingAt("deny", "2026-06-01T12:00:00Z")], planA, now)
          .sharing,
      ).toBe(false);
    });

    it("does not let a Consent with a past end decide", () => {
      const state = sharingState(
        [
          startingAt("permit", "2026-01-01"),
          withPeriod("deny", { start: "2026-03-01", end: "2026-04-01" }),
        ],
        planA,
        now,
      );
      expect(state.sharing).toBe(true);
      expect(state.since).toBe("2026-01-01");
    });

    it.each([
      ["2026-06-01", false],
      ["2026-05-31", true],
      ["2026-06", false],
      ["2026-05", true],
      ["2026", false],
      ["2025", true],
      ["2026-06-01T12:00:00", false],
      ["2026-06-01T11:59:59.999", true],
      ["2026-06-01T12:00:00.001", false],
      ["2026-06-01T12:00:01", false],
      ["2026-06-01T13:00:00", false],
      ["2026-06-01T12:00:01+00:00", false],
      ["2026-06-01T11:59:59Z", true],
      ["garbage", false],
    ])("reads the end %s as ended: %s", (end, ended) => {
      const state = sharingState(
        [withPeriod("deny", { start: "2026-01-01", end })],
        planA,
        now,
      );
      expect(state.sharing).toBe(ended);
    });

    it("uses lastUpdated, then deny before permit, when the starts are equal", () => {
      const older = startingAt("deny", "2026-03-01", "2026-03-01T08:00:00Z");
      const newer = startingAt("permit", "2026-03-01", "2026-03-01T09:00:00Z");
      expect(sharingState([older, newer], planA, now).sharing).toBe(true);
      expect(
        sharingState(
          [
            startingAt("permit", "2026-03-01"),
            startingAt("deny", "2026-03-01"),
          ],
          planA,
          now,
        ).sharing,
      ).toBe(false);
    });
  });
});

describe("buildProviderConsent", () => {
  const payer = { reference: "Organization/payer-1", display: "Payer" };
  const now = new Date("2025-03-05T09:30:00.000Z");

  it.each(["deny", "permit"] as const)("builds the record for %s", (type) => {
    const built = buildProviderConsent("42", payer, type, now);
    expect(built).toMatchObject({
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
      patient: { reference: "Patient/42" },
      performer: [{ reference: "Patient/42" }],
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
        period: { start: "2025-03-05T09:30:00.000Z" },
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
                url: `${IG}/StructureDefinition/pdex-provider-access-use-case`,
                valueBoolean: true,
              },
            ],
          },
        ],
      },
    });
    const codes = built.category.flatMap((c) => c.coding?.map((k) => k.code));
    expect(codes).toEqual(["IDSCL", "provider-access"]);
    expect(built.category[0].coding?.[0].system).toBe(
      "http://terminology.hl7.org/CodeSystem/v3-ActCode",
    );
    expect(built.category[1].coding?.[0].system).toBe(PURPOSE_SYSTEM);
  });
});

describe("formatPeriod", () => {
  it("shows a full period, or one open side", () => {
    expect(formatPeriod({ start: "2026-11-01", end: "2027-04-30" })).toBe(
      "11/01/2026 to 04/30/2027",
    );
    expect(formatPeriod({ start: "2026-11-01" })).toBe("from 11/01/2026");
    expect(formatPeriod({ end: "2027-04-30" })).toBe("until 04/30/2027");
    expect(formatPeriod(undefined)).toBeUndefined();
  });
});

const PAS = "http://hl7.org/fhir/us/davinci-pas/StructureDefinition";
const PDEX_STRUCTURE = `${IG}/StructureDefinition`;

describe("decisionDate and validityPeriod", () => {
  const item = [
    {
      sequence: 1,
      extension: [
        {
          url: `${PAS}/extension-itemPreAuthIssueDate`,
          valueDate: "2026-11-02",
        },
        {
          url: `${PAS}/extension-itemPreAuthPeriod`,
          valuePeriod: { end: "2027-01-01" },
        },
      ],
    },
  ] as ExplanationOfBenefit["item"];

  it("prefers the issue date of an item, then the time of the adjudication", () => {
    const adjudication = adjudicationWith({
      url: `${PDEX_STRUCTURE}/base-ext-when-adjudicated`,
      valueDateTime: "2026-11-03T10:00:00Z",
    });
    expect(decisionDate(eob({ item, adjudication }))).toBe("2026-11-02");
    expect(decisionDate(eob({ adjudication }))).toBe("2026-11-03T10:00:00Z");
    expect(decisionDate(eob())).toBeUndefined();
  });

  it("prefers preAuthRefPeriod, then the period of an item", () => {
    const preAuthRefPeriod = [{ start: "2026-11-01" }];
    expect(validityPeriod(eob({ item, preAuthRefPeriod }))).toEqual({
      start: "2026-11-01",
    });
    expect(validityPeriod(eob({ item }))).toEqual({ end: "2027-01-01" });
    expect(validityPeriod(eob())).toBeUndefined();
  });
});

describe("authorizationNumber", () => {
  it("reads the number at the request, else at an item", () => {
    expect(
      authorizationNumber(
        eob({
          adjudication: adjudicationWith(reviewExtension("A1", "x", "N1")),
        }),
      ),
    ).toBe("N1");
    expect(
      authorizationNumber(
        eob({
          item: [
            {
              sequence: 1,
              adjudication: adjudicationWith(reviewExtension("A1", "x", "N2")),
            },
          ],
        } as Partial<ExplanationOfBenefit>),
      ),
    ).toBe("N2");
    expect(
      authorizationNumber(eob({ adjudication: adjudicationWith() })),
    ).toBeUndefined();
  });
});

describe("item codes", () => {
  it("gives the label and the raw code of an item, and nothing for an empty code", () => {
    expect(itemDecision(itemWith("A3"))).toBe("Denied");
    expect(itemDecisionCode(itemWith("A3"))).toBe("A3");
    const empty = {
      ...itemWith(),
      adjudication: adjudicationWith(reviewExtension("")),
    };
    expect(itemDecision(empty)).toBeUndefined();
    expect(itemDecisionCode(empty)).toBeUndefined();
  });

  it("gives the code even when the status is cancelled", () => {
    expect(
      reviewCodeOf(
        eob({
          status: "cancelled",
          adjudication: adjudicationWith(reviewExtension("A1")),
        }),
      ),
    ).toBe("A1");
  });
});

describe("codedText", () => {
  it("adds the code to the text, and shows an equal code one time", () => {
    const coding = [{ code: "E11.9", display: "Type 2 diabetes" }];
    expect(codedText({ coding })).toBe("Type 2 diabetes (E11.9)");
    expect(codedText({ text: "Diabetes", coding })).toBe("Diabetes (E11.9)");
    expect(codedText({ text: "Diabetes" })).toBe("Diabetes");
    expect(codedText({ coding: [{ code: "E11.9" }] })).toBe("E11.9");
    expect(codedText({ coding: [{ code: "X", display: "" }] })).toBe("X");
    expect(codedText(undefined)).toBe("");
  });
});

describe("coveragePlanName", () => {
  const coverage = (fields: Partial<Coverage> = {}): Coverage => ({
    resourceType: "Coverage",
    status: "active",
    beneficiary: { reference: "Patient/1" },
    payor: [],
    ...fields,
  });

  it("uses the name of the plan class, then its value, then the type", () => {
    const type = { coding: [{ code: "plan" }] };
    const plan = (fields: Partial<Coverage>) =>
      coveragePlanName(coverage(fields));
    expect(plan({ class: [{ type, value: "P1", name: "Gold" }] })).toBe("Gold");
    expect(plan({ class: [{ type, value: "P1" }] })).toBe("P1");
    expect(plan({ type: { text: "HMO" } })).toBe("HMO");
    expect(plan({})).toBeUndefined();
  });
});

describe("payer-to-payer opt-in", () => {
  const HREX =
    "http://hl7.org/fhir/us/davinci-hrex/StructureDefinition-hrex-consent.html";
  const NPI = "http://hl7.org/fhir/sid/us-npi";
  const now = new Date(2026, 11, 1, 10, 30);
  const prior: Organization = {
    resourceType: "Organization",
    id: "payer-b",
    name: "Northgate Mutual",
    identifier: [{ value: "no-system" }, { system: NPI, value: "1999900024" }],
  };
  const current: Organization = {
    resourceType: "Organization",
    id: "payer-a",
    name: "Harbor Health",
    identifier: [{ system: NPI, value: "1999900016" }],
  };
  const build = (scope: "regular" | "sensitive" = "sensitive") =>
    buildPayerToPayerConsent({
      memberId: "member-1",
      priorPayer: prior,
      currentPayer: current,
      scope,
      end: "2027-12-01",
      now,
      sourceId: "0b0c0d0e-1111-2222-3333-444455556666",
    });

  describe("buildPayerToPayerConsent", () => {
    it("builds the record of the design, with no meta", () => {
      const consent = build();
      expect(consent.meta).toBeUndefined();
      expect(consent).toMatchObject({
        resourceType: "Consent",
        status: "active",
        scope: { coding: [{ code: "patient-privacy" }] },
        patient: { reference: "Patient/member-1" },
        performer: [{ reference: "Patient/member-1" }],
        sourceReference: {
          identifier: {
            system: "urn:ietf:rfc:3986",
            value: "urn:uuid:0b0c0d0e-1111-2222-3333-444455556666",
          },
          display: "Opt-in recorded on the patient page",
        },
        policy: [{ uri: `${HREX}#sensitive` }],
      });
      expect(consent.category).toEqual([
        {
          coding: [
            {
              system: "http://terminology.hl7.org/CodeSystem/v3-ActCode",
              code: "IDSCL",
            },
          ],
        },
        { coding: [{ system: PURPOSE_SYSTEM, code: "payer-to-payer" }] },
      ]);
      expect(consent.provision).toEqual({
        type: "permit",
        period: { start: now.toISOString(), end: "2027-12-01" },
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
            reference: {
              reference: "Organization/payer-b",
              identifier: { system: NPI, value: "1999900024" },
              display: "Northgate Mutual",
            },
          },
          {
            role: {
              coding: [
                {
                  system:
                    "http://terminology.hl7.org/CodeSystem/v3-ParticipationType",
                  code: "IRCP",
                },
              ],
            },
            reference: {
              reference: "Organization/payer-a",
              identifier: { system: NPI, value: "1999900016" },
              display: "Harbor Health",
            },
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
          },
        ],
      });
    });

    it("gives an actor with no identifier key for a payer with no identifier", () => {
      const consent = buildPayerToPayerConsent({
        memberId: "m",
        priorPayer: { resourceType: "Organization", id: "bare", name: "Bare" },
        currentPayer: current,
        scope: "regular",
        end: "2027-01-01",
        now,
        sourceId: "u",
      });
      const [performer] = consent.provision?.actor ?? [];
      expect(performer.reference).toEqual({
        reference: "Organization/bare",
        display: "Bare",
      });
      expect(JSON.stringify(performer)).not.toContain("identifier");
    });
  });

  describe("isPayerToPayerConsent", () => {
    it("refuses the code of a different system, an inactive record and a provider access record", () => {
      const consent: Consent = {
        ...build(),
        category: [
          {
            coding: [
              { system: "http://example.org/other", code: "payer-to-payer" },
            ],
          },
        ],
      };
      expect(isPayerToPayerConsent(consent)).toBe(false);
      expect(isPayerToPayerConsent({ ...build(), status: "inactive" })).toBe(
        false,
      );
      const provider = buildProviderConsent(
        "m",
        { reference: "Organization/p" },
        "permit",
        now,
      );
      expect(isPayerToPayerConsent(provider)).toBe(false);
    });
  });

  describe("endPayerToPayer", () => {
    it("sets the end to the time, keeps the type, the start and the rest", () => {
      const later = new Date(2027, 0, 5, 9, 0);
      const ended = endPayerToPayer(build(), later);
      expect(ended.provision?.type).toBe("permit");
      expect(ended.provision?.period).toEqual({
        start: now.toISOString(),
        end: later.toISOString(),
      });
      expect(ended.provision?.actor).toEqual(build().provision?.actor);
      expect(ended.policy).toEqual(build().policy);
    });

    it("works for a record with no provision and does not change its input", () => {
      const bare: Consent = { ...build(), provision: undefined };
      expect(endPayerToPayer(bare, now).provision).toEqual({
        period: { end: now.toISOString() },
      });
      const original = build();
      const copy = structuredClone(original);
      endPayerToPayer(original, now);
      expect(original).toEqual(copy);
    });
  });

  describe("activePayerToPayerConsent", () => {
    const withId = (
      id: string,
      start: Date,
      end = "2099-12-31",
      org = prior,
    ): Consent => ({
      ...buildPayerToPayerConsent({
        memberId: "m",
        priorPayer: org,
        currentPayer: current,
        scope: "sensitive",
        end,
        now: start,
        sourceId: id,
      }),
      id,
    });
    const earlier = new Date(2026, 0, 1);
    const named = { reference: "Organization/payer-b" };
    const currentTarget = {
      reference: "Organization/payer-a",
      organization: current,
    };

    it("finds the record by the reference of the performer actor", () => {
      const consent = withId("c1", earlier);
      expect(
        activePayerToPayerConsent([consent], named, currentTarget, now),
      ).toBe(consent);
    });

    it("finds the record by the identifier when the reference differs", () => {
      const consent = withId("c1", earlier);
      expect(
        activePayerToPayerConsent(
          [consent],
          { reference: "Organization/other-id", organization: prior },
          currentTarget,
          now,
        ),
      ).toBe(consent);
    });

    it("does not match the IRCP actor, a different payer or a record that is not payer-to-payer", () => {
      const consent = withId("c1", earlier);
      expect(
        activePayerToPayerConsent(
          [consent],
          { reference: "Organization/payer-a" },
          currentTarget,
          now,
        ),
      ).toBeUndefined();
      const provider = buildProviderConsent(
        "m",
        { reference: "Organization/payer-b" },
        "permit",
        now,
      );
      expect(
        activePayerToPayerConsent([provider], named, currentTarget, now),
      ).toBeUndefined();
      expect(
        activePayerToPayerConsent(
          [{ ...consent, provision: undefined }],
          named,
          currentTarget,
          now,
        ),
      ).toBeUndefined();
    });

    it("ignores an actor with no role or no reference, with no error", () => {
      const good = withId("good", earlier);
      const bad: Consent = {
        ...withId("bad", earlier),
        provision: {
          type: "permit",
          period: { start: earlier.toISOString() },
          actor: [
            { reference: { reference: "Organization/payer-b" } },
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
            },
          ] as unknown as NonNullable<Consent["provision"]>["actor"],
        },
      };
      expect(
        activePayerToPayerConsent(
          [bad, good],
          { ...named, organization: prior },
          currentTarget,
          now,
        ),
      ).toBe(good);
    });

    it("handles a record with no period, with no error, and prefers one with a start", () => {
      const noPeriod: Consent = {
        ...withId("none", earlier),
        provision: { ...withId("none", earlier).provision, period: undefined },
      };
      expect(
        activePayerToPayerConsent([noPeriod], named, currentTarget, now)?.id,
      ).toBe("none");
      const dated = withId("dated", earlier);
      expect(
        activePayerToPayerConsent([noPeriod, dated], named, currentTarget, now)
          ?.id,
      ).toBe("dated");
      expect(
        activePayerToPayerConsent([dated, noPeriod], named, currentTarget, now)
          ?.id,
      ).toBe("dated");
    });

    it("gives nothing for an ended record or no payer", () => {
      const ended = endPayerToPayer(withId("c1", earlier), now);
      expect(
        activePayerToPayerConsent([ended], named, currentTarget, now),
      ).toBeUndefined();
      expect(
        activePayerToPayerConsent(
          [withId("c3", earlier)],
          {},
          currentTarget,
          now,
        ),
      ).toBeUndefined();
    });

    it("gives the one with the newest start when two are active", () => {
      const old = withId("old", new Date(2026, 0, 1));
      const fresh = withId("fresh", new Date(2026, 5, 1));
      expect(
        activePayerToPayerConsent([old, fresh], named, currentTarget, now)?.id,
      ).toBe("fresh");
      expect(
        activePayerToPayerConsent([fresh, old], named, currentTarget, now)?.id,
      ).toBe("fresh");
    });

    it("does not find a record whose IRCP actor names a different payer", () => {
      const consent = withId("c1", earlier);
      expect(
        activePayerToPayerConsent(
          [consent],
          named,
          { reference: "Organization/payer-c" },
          now,
        ),
      ).toBeUndefined();
      expect(
        activePayerToPayerConsent([consent], named, {}, now),
      ).toBeUndefined();
    });
  });

  describe("payerToPayerState", () => {
    it("is on for a permit record in its period, with the end and the scope", () => {
      expect(payerToPayerState(build("regular"), now)).toEqual({
        on: true,
        until: "2027-12-01",
        scope: "regular",
      });
    });

    it("is on during the whole end day and off the day after, for a date end", () => {
      expect(
        payerToPayerState(build(), new Date(2027, 11, 1, 23, 59)),
      ).toMatchObject({ on: true });
      expect(
        payerToPayerState(build(), new Date(2027, 11, 2, 0, 0)),
      ).toMatchObject({ on: false });
    });

    it("is on while now is before an end with a time, and off at that time", () => {
      const ended = (end: Date) => endPayerToPayer(build(), end);
      const end = new Date(2026, 11, 1, 12, 0, 0);
      expect(
        payerToPayerState(ended(end), new Date(2026, 11, 1, 11, 59, 59)).on,
      ).toBe(true);
      expect(payerToPayerState(ended(end), end).on).toBe(false);
    });

    it("is off for a future start, a deny, an inactive record, no provision and no record", () => {
      const record = build();
      const { provision } = record;
      expect(payerToPayerState(record, new Date(2026, 11, 1, 9, 0)).on).toBe(
        false,
      );
      for (const off of [
        { ...record, provision: { ...provision, type: "deny" as const } },
        { ...record, status: "inactive" as const },
        { ...record, provision: undefined },
        undefined,
      ]) {
        expect(payerToPayerState(off, now).on).toBe(false);
      }
    });

    it("is on with no end date, and gives no scope for an unknown policy", () => {
      const open: Consent = {
        ...build(),
        policy: [{ uri: "http://example.org/policy#other" }],
        provision: { type: "permit", period: { start: now.toISOString() } },
      };
      expect(payerToPayerState(open, now)).toEqual({
        on: true,
        until: undefined,
        scope: undefined,
      });
    });
  });

  it("localDateString gives the local date with padding", () => {
    expect(localDateString(new Date(2027, 0, 5, 23, 59))).toBe("2027-01-05");
  });
});

describe("organizationPayor", () => {
  const coverage = (payor?: Reference[]) => ({ payor }) as Coverage;

  it("gives the first Organization payor, relative or absolute", () => {
    const relative = { reference: "Organization/payer-1" };
    const absolute = { reference: "https://host/fhir/Organization/x" };
    const patient = { reference: "Patient/1" };
    expect(organizationPayor(coverage([patient, relative]))).toBe(relative);
    expect(organizationPayor(coverage([absolute]))).toBe(absolute);
    expect(organizationPayor(coverage())).toBeUndefined();
  });
});

describe("plan list", () => {
  const A = { reference: "Organization/a" };
  const B = { reference: "Organization/b" };
  const cov = (
    status: string,
    payor: Reference[],
    subscriberId?: string,
  ): Coverage =>
    ({ resourceType: "Coverage", status, payor, subscriberId }) as Coverage;

  describe("planOptions", () => {
    it("gives one plan for two active Coverages of the same payer", () => {
      expect(
        planOptions([cov("active", [A]), cov("active", [{ ...A }])]),
      ).toEqual([A]);
    });

    it("lists the plans of active Coverages first", () => {
      expect(planOptions([cov("cancelled", [B]), cov("active", [A])])).toEqual([
        A,
        B,
      ]);
    });

    it("adds nothing for a Coverage with only a Patient payor", () => {
      expect(
        planOptions([cov("active", [{ reference: "Patient/1" }])]),
      ).toEqual([]);
    });
  });

  it("selectedPlan gives the wanted plan, else the first plan", () => {
    expect(selectedPlan([A, B], "Organization/b")).toBe(B);
    expect(selectedPlan([A, B], "Organization/x")).toBe(A);
    expect(selectedPlan([A, B], undefined)).toBe(A);
  });

  it("planMemberId prefers an active Coverage and ignores another payer", () => {
    const own = [cov("cancelled", [A], "old"), cov("active", [A], "new")];
    expect(planMemberId([cov("active", [B], "b-1"), ...own], A)).toBe("new");
    expect(planMemberId([cov("active", [B], "b-1")], A)).toBeUndefined();
    expect(planMemberId(own, undefined)).toBeUndefined();
  });
});

describe("namesOrganization", () => {
  const NPI = "http://hl7.org/fhir/sid/us-npi";
  const organization: Organization = {
    resourceType: "Organization",
    id: "payer-a",
    identifier: [{ system: NPI, value: "1999900016" }],
  };

  it("is true for relative references with the same type and id", () => {
    expect(
      namesOrganization(
        { reference: "Organization/payer-a/_history/2" },
        { reference: "Organization/payer-a" },
      ),
    ).toBe(true);
  });

  it("is true for equal reference texts, also absolute ones", () => {
    const url = "https://example.org/fhir/Organization/payer-a";
    expect(namesOrganization({ reference: url }, { reference: url })).toBe(
      true,
    );
  });

  it("is true for an equal identifier, also next to a URL of another server", () => {
    const identifier = { system: NPI, value: "1999900016" };
    const reference = "https://other.example/fhir/Organization/x";
    expect(namesOrganization({ identifier }, { organization })).toBe(true);
    expect(
      namesOrganization(
        { reference, identifier },
        { reference: "Organization/payer-a", organization },
      ),
    ).toBe(true);
  });

  it("is false for a URL of another server with the same id, on each side", () => {
    const absolute = {
      reference: "https://other.example/fhir/Organization/payer-a",
    };
    const relative = { reference: "Organization/payer-a" };
    expect(namesOrganization(absolute, relative)).toBe(false);
    expect(namesOrganization(relative, absolute)).toBe(false);
  });

  describe("with the URL of the target server", () => {
    const serverUrl = "http://a.example/fhir";
    const wanted = { reference: "Organization/payer-a", serverUrl };

    it("matches a full URL of the target server to a relative target", () => {
      expect(
        namesOrganization(
          { reference: `${serverUrl}/Organization/payer-a` },
          wanted,
        ),
      ).toBe(true);
      expect(
        namesOrganization(
          { reference: `${serverUrl}/Organization/payer-a` },
          { ...wanted, serverUrl: `${serverUrl}/` },
        ),
      ).toBe(true);
    });

    it("matches a relative reference to a full URL target of the server", () => {
      expect(
        namesOrganization(
          { reference: "Organization/payer-a" },
          { reference: `${serverUrl}/Organization/payer-a`, serverUrl },
        ),
      ).toBe(true);
    });

    it("does not match a URL of another host, or one that only shares the prefix", () => {
      for (const base of ["http://b.example/fhir", "http://a.example/fhir2"]) {
        const reference = `${base}/Organization/payer-a`;
        expect(namesOrganization({ reference }, wanted)).toBe(false);
      }
    });

    it("resolves a path-only server URL against the page origin", () => {
      const path = { reference: "Organization/payer-a", serverUrl: "/fhir" };
      expect(
        namesOrganization(
          {
            reference: `${window.location.origin}/fhir/Organization/payer-a`,
          },
          path,
        ),
      ).toBe(true);
      expect(
        namesOrganization({ reference: "/fhir/Organization/payer-a" }, path),
      ).toBe(false);
    });
  });

  it("is false with no reference and no identifier, or a different identifier", () => {
    expect(
      namesOrganization(
        {},
        { reference: "Organization/payer-a", organization },
      ),
    ).toBe(false);
    expect(namesOrganization(undefined, { organization })).toBe(false);
    expect(
      namesOrganization(
        { identifier: { system: NPI, value: "other" } },
        { organization },
      ),
    ).toBe(false);
  });
});
