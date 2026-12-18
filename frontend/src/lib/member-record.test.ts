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
  payerActorReference,
  payerToPayerState,
  planMemberId,
  planOptions,
  priorAuthStatus,
  reviewAction,
  reviewActionLabel,
  reviewCodeOf,
  selectedPlan,
  sharingState,
  sourcesOf,
  validityPeriod,
  withCode,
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

  it("is a source of each target of a Provenance", () => {
    const shared = provenance(
      ["Encounter/6", "Encounter/7"],
      [agent("author", "Organization/1")],
    );
    expect(sourcesOf(encounter, [shared])).toHaveLength(1);
    expect(
      sourcesOf({ resourceType: "Encounter", id: "7" }, [shared]),
    ).toHaveLength(1);
  });

  it("gives one entry for each agent, with role, who, and date", () => {
    const source = provenance(
      ["Encounter/6"],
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
    const withDisplay: Extension = {
      url: `${IG}/StructureDefinition/ProvenanceSourceFrom`,
      valueCodeableConcept: {
        coding: [{ code: "hl7ccda", display: "HL7 C-CDA" }],
      },
    };
    const withCode: Extension = {
      url: `${IG}/StructureDefinition/ProvenanceSourceFrom`,
      valueCodeableConcept: { coding: [{ code: "hl7ccda" }] },
    };
    const make = (extension: Extension) =>
      sourcesOf(encounter, [
        provenance(["Encounter/6"], [agent("author", "Organization/1")], {
          entity: [
            { role: "source", what: { display: "x" }, extension: [extension] },
          ],
        }),
      ]);
    expect(make(withDisplay)[0].format).toBe("HL7 C-CDA");
    expect(make(withCode)[0].format).toBe("hl7ccda");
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

  it("gives an empty list with no Provenance", () => {
    expect(sourcesOf(encounter, [])).toEqual([]);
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

describe("reviewAction", () => {
  it("reads the number and the code", () => {
    const result = reviewAction({
      extension: [reviewExtension("A1", "Certified in total", "AUTH0001")],
    });
    expect(result?.number).toBe("AUTH0001");
    expect(result?.code?.code).toBe("A1");
  });

  it("gives undefined with no review action", () => {
    expect(reviewAction(undefined)).toBeUndefined();
    expect(reviewAction({ extension: [] })).toBeUndefined();
  });
});

describe("reviewActionLabel", () => {
  it("gives the member label of a known code", () => {
    expect(reviewActionLabel({ code: "A3", display: "Not certified" })).toBe(
      "Denied",
    );
  });

  it("gives the display of an unknown code, else the code", () => {
    expect(reviewActionLabel({ code: "ZZ", display: "Other" })).toBe("Other");
    expect(reviewActionLabel({ code: "ZZ" })).toBe("ZZ");
  });
});

describe("priorAuthStatus", () => {
  it("gives Cancelled for status cancelled, before any code", () => {
    const result = priorAuthStatus(
      eob({
        status: "cancelled",
        adjudication: adjudicationWith(reviewExtension("A1")),
      }),
    );
    expect(result.label).toBe("Cancelled");
  });

  it.each([
    ["entered-in-error", "Entered in error"],
    ["draft", "Draft"],
  ] as const)(
    "gives %s the label %s with no payer text, before any code",
    (status, label) => {
      expect(
        priorAuthStatus(
          eob({
            status,
            adjudication: adjudicationWith(reviewExtension("A1")),
          }),
        ),
      ).toEqual({ label, code: status });
    },
  );

  it.each([
    ["A1", "Approved"],
    ["A2", "Partially approved"],
    ["A3", "Denied"],
    ["A4", "Pending"],
    ["A6", "Approved with changes"],
    ["C", "Cancelled"],
  ])("maps the code %s at the request to %s", (code, label) => {
    const result = priorAuthStatus(
      eob({
        adjudication: adjudicationWith(reviewExtension(code, "Sent by payer")),
      }),
    );
    expect(result).toEqual({ label, payerText: "Sent by payer", code });
  });

  it("uses the code as the payer text with no display", () => {
    const result = priorAuthStatus(
      eob({ adjudication: adjudicationWith(reviewExtension("A1")) }),
    );
    expect(result.payerText).toBe("A1");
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

  it("gives the label of equal codes at the items", () => {
    const result = priorAuthStatus(
      eob({ item: [itemWith("A1"), itemWith("A1")] }),
    );
    expect(result.label).toBe("Approved");
  });

  it("gives Decided by item for different codes at the items", () => {
    const result = priorAuthStatus(
      eob({ item: [itemWith("A3"), itemWith("A4")] }),
    );
    expect(result).toEqual({ label: "Decided by item", payerText: undefined });
    expect(result.code).toBeUndefined();
  });

  it("gives the review code of equal item codes as the raw code", () => {
    expect(
      priorAuthStatus(eob({ item: [itemWith("A1"), itemWith("A1")] })).code,
    ).toBe("A1");
  });

  it("gives Decided by item when an item with a code is next to an item with none", () => {
    const result = priorAuthStatus(eob({ item: [itemWith("A1"), itemWith()] }));
    expect(result).toEqual({ label: "Decided by item", payerText: undefined });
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

  it.each([
    ["queued", "Pending"],
    ["partial", "In review"],
    ["complete", "Complete"],
    ["error", "Error"],
  ] as const)(
    "gives the label of outcome %s when there is no code",
    (outcome, label) => {
      expect(priorAuthStatus(eob({ outcome, item: [itemWith()] }))).toEqual({
        label,
        payerText: undefined,
        code: outcome,
      });
    },
  );
});

function slice(
  code: string,
  extra: Partial<ExplanationOfBenefitItemAdjudication> = {},
): ExplanationOfBenefitItemAdjudication {
  return { category: { coding: [{ system: DISCRIMINATOR, code }] }, ...extra };
}

describe("adjudicationValue and denialReasons", () => {
  const list = [
    slice("allowedunits", { value: 10 }),
    slice("consumedunits", { value: 3 }),
    slice("denialreason", { reason: { text: "Not covered" } }),
    {
      category: {
        coding: [{ system: "http://example.org", code: "allowedunits" }],
      },
      value: 99,
    },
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

  it("does not use an adjudication of another category", () => {
    const other = [
      {
        category: {
          coding: [{ system: "http://example.org", code: "allowedunits" }],
        },
        value: 99,
      },
    ];
    expect(adjudicationValue(other, "allowedunits")).toBeUndefined();
    expect(adjudicationValue(undefined, "allowedunits")).toBeUndefined();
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
  it("accepts an active record with the provider-access category", () => {
    expect(isProviderAccessConsent(consent())).toBe(true);
    expect(isProviderAccessConsent(consent({ meta: undefined }))).toBe(true);
  });

  it("refuses a record with the provider profile and no category", () => {
    expect(isProviderAccessConsent(consent({ category: undefined }))).toBe(
      false,
    );
  });

  it("refuses a record with no category and no provider profile, with no error", () => {
    const bare = { resourceType: "Consent", status: "active" } as Consent;
    expect(isProviderAccessConsent(bare)).toBe(false);
  });

  it("refuses an inactive record", () => {
    expect(isProviderAccessConsent(consent({ status: "inactive" }))).toBe(
      false,
    );
  });

  it("refuses a record with the HRex profile and no provider-access category", () => {
    expect(
      isProviderAccessConsent(
        consent({
          category: [{ coding: [{ code: "IDSCL" }] }],
          meta: {
            profile: [
              "http://hl7.org/fhir/us/davinci-hrex/StructureDefinition/hrex-consent",
            ],
          },
        }),
      ),
    ).toBe(false);
  });
});

describe("sharingState", () => {
  const planA = { reference: "Organization/payer-a" };
  const denyOf = (organization: Consent["organization"]) =>
    consent({
      organization,
      provision: { type: "deny", period: { start: "2025-01-01" } },
    });

  it("is not changed by a deny record of a different plan", () => {
    const state = sharingState(
      [denyOf([{ reference: "Organization/payer-b" }])],
      planA,
    );
    expect(state).toEqual({ sharing: true, since: undefined, history: [] });
    expect(
      sharingState([denyOf([{ reference: "Organization/payer-b" }])], {
        reference: "Organization/payer-b",
      }).sharing,
    ).toBe(false);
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

  it("does not count a record with no organization", () => {
    expect(sharingState([denyOf(undefined)], planA).sharing).toBe(true);
  });

  it("is on with an empty history when there is no record", () => {
    expect(sharingState([], planA)).toEqual({
      sharing: true,
      since: undefined,
      history: [],
    });
  });

  it("is off for the deny record of the IG example", () => {
    const example = consent({
      id: "no-consent-1",
      patient: { reference: "Patient/1" },
      provision: { type: "deny", period: { start: "2024-06-11" } },
    });
    const state = sharingState([example], planA);
    expect(state.sharing).toBe(false);
    expect(state.since).toBe("2024-06-11");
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

  it("uses meta.lastUpdated when the starts are equal", () => {
    const state = sharingState(
      [
        startingAt("permit", "2025-03-05", "2025-03-05T08:00:00Z"),
        startingAt("deny", "2025-03-05", "2025-03-05T09:00:00Z"),
      ],
      planA,
    );
    expect(state.sharing).toBe(false);
  });

  it("does not use an inactive record or a record that is not provider access", () => {
    const state = sharingState(
      [
        consent({
          status: "inactive",
          provision: { type: "deny", period: { start: "2030-01-01" } },
        }),
        consent({
          category: [{ coding: [{ code: "IDSCL" }] }],
          meta: {
            profile: [
              "http://hl7.org/fhir/us/davinci-hrex/StructureDefinition/hrex-consent",
            ],
          },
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
        [startingAt("deny", "2026-01-01"), withPeriod("permit", {})],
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

    it("is on when no Consent decides", () => {
      const state = sharingState(
        [withPeriod("deny", { start: "2030-01-01" })],
        planA,
        now,
      );
      expect(state.sharing).toBe(true);
      expect(state.since).toBeUndefined();
      expect(state.history).toHaveLength(1);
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

  it("builds a record that counts as provider access", () => {
    expect(
      isProviderAccessConsent(buildProviderConsent("42", payer, "deny", now)),
    ).toBe(true);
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

describe("decisionDate", () => {
  it("prefers the issue date of an item", () => {
    const result = decisionDate(
      eob({
        item: [
          {
            sequence: 1,
            extension: [
              {
                url: `${PAS}/extension-itemPreAuthIssueDate`,
                valueDate: "2026-11-02",
              },
            ],
          },
        ],
        adjudication: [
          {
            category: { text: "submitted" },
            extension: [
              {
                url: `${PDEX_STRUCTURE}/base-ext-when-adjudicated`,
                valueDateTime: "2026-11-03T10:00:00Z",
              },
            ],
          },
        ],
      } as Partial<ExplanationOfBenefit>),
    );
    expect(result).toBe("2026-11-02");
  });

  it("falls back to the time of the adjudication", () => {
    const result = decisionDate(
      eob({
        adjudication: [
          {
            category: { text: "submitted" },
            extension: [
              {
                url: `${PDEX_STRUCTURE}/base-ext-when-adjudicated`,
                valueDateTime: "2026-11-03T10:00:00Z",
              },
            ],
          },
        ],
      }),
    );
    expect(result).toBe("2026-11-03T10:00:00Z");
  });

  it("gives undefined with neither", () => {
    expect(decisionDate(eob())).toBeUndefined();
  });
});

describe("validityPeriod", () => {
  it("prefers preAuthRefPeriod", () => {
    expect(
      validityPeriod(eob({ preAuthRefPeriod: [{ start: "2026-11-01" }] })),
    ).toEqual({ start: "2026-11-01" });
  });

  it("falls back to the period of an item", () => {
    expect(
      validityPeriod(
        eob({
          item: [
            {
              sequence: 1,
              extension: [
                {
                  url: `${PAS}/extension-itemPreAuthPeriod`,
                  valuePeriod: { end: "2027-01-01" },
                },
              ],
            },
          ],
        } as Partial<ExplanationOfBenefit>),
      ),
    ).toEqual({ end: "2027-01-01" });
  });

  it("gives undefined with neither", () => {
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
    expect(authorizationNumber(eob())).toBeUndefined();
  });
});

describe("itemDecision", () => {
  it("gives the label of the first review code of an item", () => {
    expect(itemDecision(itemWith("A3"))).toBe("Denied");
    expect(itemDecision(itemWith())).toBeUndefined();
  });

  it("counts an empty code text as no code", () => {
    const item = {
      sequence: 1,
      adjudication: adjudicationWith(reviewExtension("")),
    } as NonNullable<ExplanationOfBenefit["item"]>[number];
    expect(itemDecision(item)).toBeUndefined();
  });
});

describe("reviewCodeOf", () => {
  it("gives the code at the request, then the equal code of the items", () => {
    expect(
      reviewCodeOf(
        eob({
          adjudication: adjudicationWith(reviewExtension("A3")),
          item: [itemWith("A1")],
        }),
      ),
    ).toBe("A3");
    expect(reviewCodeOf(eob({ item: [itemWith("A1"), itemWith("A1")] }))).toBe(
      "A1",
    );
  });

  it("gives nothing for no code or for different item codes", () => {
    expect(reviewCodeOf(eob())).toBeUndefined();
    expect(
      reviewCodeOf(eob({ item: [itemWith("A1"), itemWith("A3")] })),
    ).toBeUndefined();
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

describe("itemDecisionCode", () => {
  it("gives the raw review code of an item, or nothing", () => {
    expect(itemDecisionCode(itemWith("A3"))).toBe("A3");
    expect(itemDecisionCode(itemWith())).toBeUndefined();
  });
});

describe("withCode", () => {
  it("adds the code in brackets", () => {
    expect(withCode("Approved", "A1")).toBe("Approved (A1)");
  });

  it("shows an equal label and code one time", () => {
    expect(withCode("A9", "A9")).toBe("A9");
  });

  it("gives the label with no code, and an empty text with no label", () => {
    expect(withCode("Approved", undefined)).toBe("Approved");
    expect(withCode("Approved", "")).toBe("Approved");
    expect(withCode(undefined, "A1")).toBe("");
  });
});

describe("codedText", () => {
  it("adds the code of the first coding to the display", () => {
    expect(
      codedText({
        coding: [
          {
            code: "E11.9",
            display: "Type 2 diabetes mellitus without complications",
          },
        ],
      }),
    ).toBe("Type 2 diabetes mellitus without complications (E11.9)");
  });

  it("adds the code to the text", () => {
    expect(codedText({ text: "Diabetes", coding: [{ code: "E11.9" }] })).toBe(
      "Diabetes (E11.9)",
    );
  });

  it("shows a code one time when it is the only text", () => {
    expect(codedText({ coding: [{ code: "E11.9" }] })).toBe("E11.9");
  });

  it("gives only the text when there is no code", () => {
    expect(codedText({ text: "Diabetes" })).toBe("Diabetes");
    expect(codedText({ text: "Diabetes", coding: [{ display: "D" }] })).toBe(
      "Diabetes",
    );
  });

  it("shows the code when the display is empty", () => {
    expect(codedText({ coding: [{ code: "X", display: "" }] })).toBe("X");
  });

  it("gives an empty text with no concept or an empty concept", () => {
    expect(codedText(undefined)).toBe("");
    expect(codedText({})).toBe("");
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

  it("uses the name of the plan class, else its value", () => {
    const planType = { coding: [{ code: "plan" }] };
    expect(
      coveragePlanName(
        coverage({ class: [{ type: planType, value: "P1", name: "Gold" }] }),
      ),
    ).toBe("Gold");
    expect(
      coveragePlanName(coverage({ class: [{ type: planType, value: "P1" }] })),
    ).toBe("P1");
  });

  it("falls back to the text, the display, or the code of the type", () => {
    expect(coveragePlanName(coverage({ type: { text: "HMO" } }))).toBe("HMO");
    expect(
      coveragePlanName(
        coverage({ type: { coding: [{ code: "H", display: "Health" }] } }),
      ),
    ).toBe("Health");
    expect(
      coveragePlanName(coverage({ type: { coding: [{ code: "H" }] } })),
    ).toBe("H");
    expect(coveragePlanName(coverage())).toBeUndefined();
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

  describe("payerActorReference", () => {
    it("gives the reference, the first complete identifier and the name", () => {
      expect(payerActorReference(prior)).toEqual({
        reference: "Organization/payer-b",
        identifier: { system: NPI, value: "1999900024" },
        display: "Northgate Mutual",
      });
    });

    it("has no identifier key when no identifier has a system and a value", () => {
      const actor = payerActorReference({
        resourceType: "Organization",
        id: "x",
        name: "No Id Plan",
        identifier: [{ value: "no-system" }],
      });
      expect(actor).toEqual({
        reference: "Organization/x",
        display: "No Id Plan",
      });
      expect("identifier" in actor).toBe(false);
      expect(
        "identifier" in
          payerActorReference({ resourceType: "Organization", id: "y" }),
      ).toBe(false);
    });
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

    it("uses the policy of the scope", () => {
      expect(build("regular").policy).toEqual([{ uri: `${HREX}#regular` }]);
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
    it("accepts an active record with the purpose category", () => {
      expect(isPayerToPayerConsent(build())).toBe(true);
    });

    it("refuses a category of a different system with the same code", () => {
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
    });

    it("refuses an inactive record and a provider access record", () => {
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

    const withPerformer = (
      consent: Consent,
      reference: Consent["performer"],
    ) => {
      const [first, ...rest] = consent.provision?.actor ?? [];
      return {
        ...consent,
        provision: {
          ...consent.provision,
          actor: [{ ...first, reference: reference?.[0] }, ...rest],
        },
      } as Consent;
    };

    it("does not match an absolute actor reference by type and id alone", () => {
      const consent = withPerformer(withId("c1", earlier), [
        { reference: "https://different.example/fhir/Organization/payer-b" },
      ]);
      expect(
        activePayerToPayerConsent([consent], named, currentTarget, now),
      ).toBeUndefined();
    });

    it("matches an absolute actor reference by an equal identifier", () => {
      const consent = withPerformer(withId("c1", earlier), [
        {
          reference: "https://different.example/fhir/Organization/payer-b",
          identifier: { system: NPI, value: "1999900024" },
        },
      ]);
      expect(
        activePayerToPayerConsent(
          [consent],
          { reference: "Organization/other-id", organization: prior },
          currentTarget,
          now,
        ),
      ).toBe(consent);
    });

    it("does not match an absolute wanted reference by type and id alone", () => {
      const consent = withId("c1", earlier);
      expect(
        activePayerToPayerConsent(
          [consent],
          { reference: "https://different.example/fhir/Organization/payer-b" },
          currentTarget,
          now,
        ),
      ).toBeUndefined();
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
      expect(
        activePayerToPayerConsent(
          [consent],
          { reference: "Organization/zzz", organization: current },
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

    it("gives nothing for an ended record, a future record, an empty list or no payer", () => {
      const ended = endPayerToPayer(withId("c1", earlier), now);
      expect(
        activePayerToPayerConsent([ended], named, currentTarget, now),
      ).toBeUndefined();
      const future = withId("c2", new Date(2027, 0, 1));
      expect(
        activePayerToPayerConsent([future], named, currentTarget, now),
      ).toBeUndefined();
      expect(
        activePayerToPayerConsent([], named, currentTarget, now),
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
    it("is off for no record", () => {
      expect(payerToPayerState(undefined, now)).toEqual({
        on: false,
        until: undefined,
        scope: undefined,
      });
    });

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

    it("is off for a record that ended one second before now", () => {
      const ended = endPayerToPayer(build(), new Date(now.getTime() - 1000));
      expect(payerToPayerState(ended, now).on).toBe(false);
    });

    it("is off at once for a record that ended at now", () => {
      expect(payerToPayerState(endPayerToPayer(build(), now), now).on).toBe(
        false,
      );
    });

    it("is on for a record with a date end equal to the current date", () => {
      const today: Consent = {
        ...build(),
        provision: {
          type: "permit",
          period: { start: now.toISOString(), end: localDateString(now) },
        },
      };
      expect(payerToPayerState(today, now).on).toBe(true);
    });

    it("is off for a permit record with an end date in the past", () => {
      const expired: Consent = {
        ...build(),
        provision: {
          type: "permit",
          period: {
            start: new Date(2026, 0, 1).toISOString(),
            end: "2026-11-30",
          },
        },
      };
      expect(payerToPayerState(expired, now).on).toBe(false);
    });

    it("is off for a start in the future, a deny record and an inactive record", () => {
      expect(payerToPayerState(build(), new Date(2026, 11, 1, 9, 0)).on).toBe(
        false,
      );
      const deny: Consent = {
        ...build(),
        provision: { ...build().provision, type: "deny" },
      };
      expect(payerToPayerState(deny, now).on).toBe(false);
      expect(
        payerToPayerState({ ...build(), status: "inactive" }, now).on,
      ).toBe(false);
    });

    it("is off for a record with no provision", () => {
      expect(
        payerToPayerState({ ...build(), provision: undefined }, now).on,
      ).toBe(false);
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

  it("returns the first Organization payor", () => {
    const organization = { reference: "Organization/payer-1" };
    expect(
      organizationPayor(coverage([{ reference: "Patient/1" }, organization])),
    ).toBe(organization);
  });

  it("returns undefined for a Coverage with no payor", () => {
    expect(organizationPayor(coverage())).toBeUndefined();
  });

  it("accepts an absolute Organization reference", () => {
    const absolute = { reference: "https://host/fhir/Organization/x" };
    expect(organizationPayor(coverage([absolute]))).toBe(absolute);
  });

  it("returns undefined when no payor is an Organization", () => {
    expect(
      organizationPayor(coverage([{ reference: "Patient/1" }])),
    ).toBeUndefined();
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

  describe("selectedPlan", () => {
    it("gives the plan with the wanted reference", () => {
      expect(selectedPlan([A, B], "Organization/b")).toBe(B);
    });

    it("gives the first plan for an unknown or missing value", () => {
      expect(selectedPlan([A, B], "Organization/x")).toBe(A);
      expect(selectedPlan([A, B], undefined)).toBe(A);
    });

    it("gives undefined for an empty list", () => {
      expect(selectedPlan([], "Organization/a")).toBeUndefined();
    });
  });

  describe("planMemberId", () => {
    it("prefers an active Coverage with a subscriber id", () => {
      expect(
        planMemberId(
          [cov("cancelled", [A], "old"), cov("active", [A], "new")],
          A,
        ),
      ).toBe("new");
    });

    it("ignores Coverages of another payer", () => {
      expect(planMemberId([cov("active", [B], "b-1")], A)).toBeUndefined();
    });

    it("gives undefined with no plan", () => {
      expect(
        planMemberId([cov("active", [A], "x")], undefined),
      ).toBeUndefined();
    });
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

  it("is true for an equal identifier of the read Organization", () => {
    expect(
      namesOrganization(
        { identifier: { system: NPI, value: "1999900016" } },
        { organization },
      ),
    ).toBe(true);
  });

  it("is false for an absolute reference with a different base and the same id", () => {
    expect(
      namesOrganization(
        { reference: "https://other.example/fhir/Organization/payer-a" },
        { reference: "Organization/payer-a" },
      ),
    ).toBe(false);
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

    it("does not match a full URL of another host with the same id", () => {
      expect(
        namesOrganization(
          { reference: "http://b.example/fhir/Organization/payer-a" },
          wanted,
        ),
      ).toBe(false);
    });

    it("does not match a URL that only shares the prefix", () => {
      expect(
        namesOrganization(
          { reference: "http://a.example/fhir2/Organization/payer-a" },
          wanted,
        ),
      ).toBe(false);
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

    it("does not match a full URL when no server URL is known", () => {
      expect(
        namesOrganization(
          { reference: `${serverUrl}/Organization/payer-a` },
          { reference: "Organization/payer-a" },
        ),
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
