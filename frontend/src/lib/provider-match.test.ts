import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Coverage, Group, Organization, Patient } from "fhir/r4";
import { describe, expect, it } from "vitest";
import {
  applyFields,
  blockFromServer,
  buildMatchRequest,
  buildMemberBlock,
  emptyFieldCount,
  fieldsFromBlock,
  groupBucket,
  isMemberBlock,
  type MemberBlock,
  type MemberFields,
  memberLabel,
  missingCountText,
  missingElements,
  requestSummary,
} from "./provider-match";

const SERVER_RESOURCES = resolve(import.meta.dirname, "../../../server/src");

function readJson(path: string) {
  return JSON.parse(readFileSync(resolve(SERVER_RESOURCES, path), "utf8"));
}

const fixture = readJson("test/resources/provider-member-match/request.json");
const payor = {
  identifier: { system: "http://hl7.org/fhir/sid/us-npi", value: "1999900016" },
  display: "Lakeshore Health Plan",
};
const attestation = {
  practitionerNpi: "1999900032",
  organizationNpi: "1999900024",
  attestedOn: "2026-12-01",
};

function member(
  given: string,
  family: string,
  gender: string,
  birthDate: string,
  providerPatientId: string,
  memberId: string,
): MemberFields {
  return {
    given,
    family,
    gender,
    birthDate,
    providerPatientId,
    memberId,
    payor,
    ...attestation,
  };
}

const members = [
  member("Elena", "Marquez", "female", "1979-03-14", "PAT-001", "LHP-204817"),
  member("Tomas", "Okafor", "male", "1964-09-02", "PAT-002", "LHP-318642"),
  member("Priya", "Raman", "female", "1991-06-27", "PAT-003", "LHP-427905"),
  member("Dana", "Whitfield", "female", "1985-01-19", "PAT-004", "LHP-999001"),
];

describe("buildMatchRequest", () => {
  it("gives the first MemberBundle of the fixture for member 1", () => {
    expect(buildMatchRequest([buildMemberBlock(members[0])])).toEqual({
      ...fixture,
      parameter: [fixture.parameter[0]],
    });
  });

  it("gives the whole fixture for the four members", () => {
    expect(buildMatchRequest(members.map(buildMemberBlock))).toEqual(fixture);
  });
});

describe("fieldsFromBlock", () => {
  it("reads back the fields of a block", () => {
    expect(fieldsFromBlock(buildMemberBlock(members[1]))).toEqual(members[1]);
  });

  it("keeps the other data of the block when a field changes", () => {
    const block = buildMemberBlock(members[0]);
    block.coverage.identifier = [{ value: "extra" }];

    const changed = applyFields(block, { ...members[0], family: "Lopez" });

    expect(changed.patient.name?.[0].family).toBe("Lopez");
    expect(changed.coverage.identifier).toEqual([{ value: "extra" }]);
  });
});

describe("applyFields", () => {
  it("keeps a deny of the JSON when the Member ID changes", () => {
    const block = buildMemberBlock(members[0]);
    block.consent.provision = { type: "deny" };
    block.consent.status = "inactive";

    const changed = applyFields(block, { ...members[0], memberId: "M-2" });

    expect(changed.coverage.subscriberId).toBe("M-2");
    expect(changed.consent.provision).toEqual({ type: "deny" });
    expect(changed.consent.status).toBe("inactive");
  });

  it("keeps an NPI system of the JSON when the NPI value changes", () => {
    const block = buildMemberBlock(members[0]);
    block.consent.performer = [
      { identifier: { system: "urn:wrong", value: "1999900032" } },
    ];

    const changed = applyFields(block, {
      ...members[0],
      practitionerNpi: "1234567893",
    });

    expect(changed.consent.performer).toEqual([
      { identifier: { system: "urn:wrong", value: "1234567893" } },
    ]);
  });

  it("keeps a second payor and a Coverage identifier when a field changes", () => {
    const block = buildMemberBlock(members[0]);
    block.coverage.payor = [payor, { display: "Second" }];
    block.coverage.identifier = [{ value: "extra" }];

    const changed = applyFields(block, { ...members[0], given: "Ana" });

    expect(changed.patient.name?.[0].given).toEqual(["Ana"]);
    expect(changed.coverage.payor).toEqual([payor, { display: "Second" }]);
    expect(changed.coverage.identifier).toEqual([{ value: "extra" }]);
  });

  it("keeps a wrong NPI system of the JSON when the NPI is cleared and typed again", () => {
    const block = buildMemberBlock(members[0]);
    block.consent.performer = [
      { identifier: { system: "urn:wrong", value: "1999900032" } },
    ];

    const cleared = applyFields(block, { ...members[0], practitionerNpi: "" });
    expect(cleared.consent.performer).toEqual([
      { identifier: { system: "urn:wrong" } },
    ]);
    const typed = applyFields(cleared, {
      ...fieldsFromBlock(cleared),
      practitionerNpi: "5",
    });
    expect(typed.consent.performer).toEqual([
      { identifier: { system: "urn:wrong", value: "5" } },
    ]);
  });

  it("keeps an identifier with an extra period when its value is cleared", () => {
    const block = buildMemberBlock(members[0]);
    block.consent.organization = [
      {
        identifier: {
          system: "http://hl7.org/fhir/sid/us-npi",
          value: "1999900024",
          period: { start: "2020-01-01" },
        },
      },
    ];

    const cleared = applyFields(block, { ...members[0], organizationNpi: "" });

    expect(cleared.consent.organization).toEqual([
      {
        identifier: {
          system: "http://hl7.org/fhir/sid/us-npi",
          period: { start: "2020-01-01" },
        },
      },
    ]);
  });

  it("starts a missing node under an existing owner from the defaults", () => {
    const block = buildMemberBlock({ ...members[0], practitionerNpi: "" });
    block.consent.performer = [{ reference: "Practitioner/1" }];
    block.patient.identifier = [{ system: "urn:other", value: "o-1" }];
    const fields = { ...fieldsFromBlock(block) };

    const changed = applyFields(block, {
      ...fields,
      practitionerNpi: "7",
      providerPatientId: "PAT-9",
    });

    expect(changed.consent.performer).toEqual([
      {
        reference: "Practitioner/1",
        identifier: { system: "http://hl7.org/fhir/sid/us-npi", value: "7" },
      },
    ]);
    expect(changed.patient.identifier).toEqual([
      { system: "urn:other", value: "o-1" },
      {
        type: {
          coding: [
            {
              system: "http://terminology.hl7.org/CodeSystem/v2-0203",
              code: "MB",
            },
          ],
        },
        system: "http://example.org/provider-org/patient-ids",
        value: "PAT-9",
      },
    ]);
  });

  it("sends no name when family and given are cleared", () => {
    const block = buildMemberBlock(members[0]);
    const changed = applyFields(block, {
      ...members[0],
      family: "",
      given: "",
    });
    expect("name" in changed.patient).toBe(false);
  });

  it("returns an equal block when no field changes", () => {
    const block = buildMemberBlock(members[2]);
    expect(applyFields(block, fieldsFromBlock(block))).toEqual(block);
  });

  it("leaves out the element of a cleared field", () => {
    const block = buildMemberBlock(members[0]);

    const changed = applyFields(block, {
      ...members[0],
      memberId: "",
      organizationNpi: "",
      payor: {},
    });

    expect("subscriberId" in changed.coverage).toBe(false);
    expect("organization" in changed.consent).toBe(false);
    expect("payor" in changed.coverage).toBe(false);
    expect(changed.consent.performer).toHaveLength(1);
  });

  it("does not change the block it gets", () => {
    const block = buildMemberBlock(members[0]);
    const copy = structuredClone(block);
    applyFields(block, { ...members[0], family: "X", memberId: "" });
    expect(block).toEqual(copy);
  });
});

describe("buildMemberBlock with empty fields", () => {
  it("sends no empty element", () => {
    const block = buildMemberBlock({
      family: "",
      given: "",
      birthDate: "",
      gender: "",
      providerPatientId: "",
      memberId: "",
      payor: {},
      practitionerNpi: "",
      organizationNpi: "",
      attestedOn: "",
    });

    expect(JSON.stringify(block)).not.toContain('""');
    expect(JSON.stringify(block)).not.toContain("[]");
    expect(JSON.stringify(block)).not.toContain("{}");
    expect(block.coverage.payor).toBeUndefined();
    expect(block.consent.performer).toBeUndefined();
    expect(block.patient.identifier).toBeUndefined();
  });
});

describe("blockFromServer", () => {
  const stored: Patient = {
    resourceType: "Patient",
    id: "member-1",
    meta: { versionId: "3", profile: ["http://example.org/p"] },
    text: { status: "generated", div: "<div>x</div>" },
    identifier: [{ system: "http://payer.example/ids", value: "M-1" }],
    name: [{ family: "Marquez", given: ["Elena"] }],
    gender: "female",
    birthDate: "1979-03-14",
  };
  const coverage: Coverage = {
    resourceType: "Coverage",
    id: "coverage-1",
    meta: { versionId: "2" },
    text: { status: "generated", div: "<div>y</div>" },
    status: "active",
    identifier: [{ value: "LHP-ID" }],
    beneficiary: { reference: "Patient/member-1" },
    payor: [{ reference: "Organization/payer-1" }],
  };
  const organization: Organization = {
    resourceType: "Organization",
    id: "payer-1",
    name: "Lakeshore Health Plan",
    identifier: [
      {
        system: "http://hl7.org/fhir/sid/us-npi",
        value: "1999900016",
        period: { start: "2020-01-01" },
      },
    ],
  };

  it("copies no stored id, meta or text into the request", () => {
    const request = buildMatchRequest([
      blockFromServer(stored, coverage, attestation, organization),
    ]);
    const parts = request.parameter?.[0].part ?? [];
    const text = JSON.stringify(request);

    // The stored Patient id is only the value of the provider patient identifier
    expect(text).not.toContain('"id":"member-1"');
    expect(text).not.toContain("Patient/member-1");
    expect(text).not.toContain('"id":"coverage-1"');
    expect(text).not.toContain("versionId");
    expect(text).not.toContain("<div>");
    expect(parts.map((part) => part.resource?.id)).toEqual([
      "req-patient-1",
      "req-coverage-1",
      "req-attestation-1",
    ]);
  });

  it("derives the fields from the stored Patient and Coverage", () => {
    const fields = fieldsFromBlock(
      blockFromServer(stored, coverage, attestation, organization),
    );

    expect(fields).toEqual({
      family: "Marquez",
      given: "Elena",
      gender: "female",
      birthDate: "1979-03-14",
      providerPatientId: "member-1",
      memberId: "LHP-ID",
      payor,
      ...attestation,
    });
    expect(
      fieldsFromBlock(
        blockFromServer(
          stored,
          { ...coverage, subscriberId: "LHP-204817" },
          attestation,
        ),
      ).memberId,
    ).toBe("LHP-204817");
  });

  it("names the payor by its stored reference with no Organization identifier", () => {
    for (const org of [undefined, { ...organization, identifier: [] }]) {
      expect(
        fieldsFromBlock(blockFromServer(stored, coverage, attestation, org))
          .payor,
      ).toEqual({ display: "Organization/payer-1" });
    }
  });

  describe("with a stored payor identifier", () => {
    const npi = {
      system: "http://hl7.org/fhir/sid/us-npi",
      value: "9876543210",
    };

    function requestPayor(payorEntry: Coverage["payor"], org?: Organization) {
      const block = blockFromServer(
        stored,
        { ...coverage, payor: payorEntry },
        attestation,
        org,
      );
      const parts = buildMatchRequest([block]).parameter?.[0].part ?? [];
      return (parts[1].resource as Coverage).payor;
    }

    it("sends the stored identifier when there is no Organization", () => {
      expect(requestPayor([{ identifier: npi }])).toEqual([
        { identifier: npi },
      ]);
    });

    it("sends the stored identifier with the stored display", () => {
      expect(
        requestPayor([{ identifier: npi, display: "Old Health Plan" }]),
      ).toEqual([{ identifier: npi, display: "Old Health Plan" }]);
    });

    it("prefers the identifier of the read Organization", () => {
      expect(
        requestPayor([{ reference: "Organization/payer-1" }], organization),
      ).toEqual([{ identifier: payor.identifier, display: payor.display }]);
    });

    it("uses the stored identifier when the Organization read failed", () => {
      expect(
        requestPayor(
          [{ reference: "Organization/payer-a", identifier: npi }],
          undefined,
        ),
      ).toEqual([{ identifier: npi }]);
    });
  });
});

describe("groupBucket", () => {
  const example = (name: string): Group =>
    readJson(`main/resources/ig-examples/${name}.json`);

  it("reads the code of the IG example Groups", () => {
    expect(
      [
        "Group-example-provider-matched-group",
        "Group-example-provider-nomatch-group",
        "Group-example-provider-consent-constrained-group",
        "Group-member-opt-out-group-001",
      ].map((name) => groupBucket(example(name))),
    ).toEqual([
      "matched",
      "non-matched",
      "consent-constrained",
      "consent-constrained",
    ]);
  });

  it("needs the full canonical URL of the profile", () => {
    const group: Group = {
      ...example("Group-example-provider-matched-group"),
      meta: {
        profile: [
          "http://example.org/StructureDefinition/pdex-provider-member-no-match",
        ],
      },
    };
    expect(groupBucket(group)).toBe("matched");
  });

  it("needs the code system of the IG for the code", () => {
    expect(
      groupBucket({
        resourceType: "Group",
        type: "person",
        actual: true,
        code: { coding: [{ system: "http://example.org/cs", code: "match" }] },
      }),
    ).toBe("unknown");
  });

  it("uses the profile before the code", () => {
    const group: Group = {
      ...example("Group-example-provider-matched-group"),
      meta: {
        profile: [
          "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-provider-member-no-match|2.2.0",
        ],
      },
    };
    expect(groupBucket(group)).toBe("non-matched");
  });

  it("gives unknown with no profile and no code of the IG", () => {
    expect(
      groupBucket({
        resourceType: "Group",
        type: "person",
        actual: true,
        code: { coding: [{ code: "other" }] },
      }),
    ).toBe("unknown");
  });
});

describe("member list helpers", () => {
  const empty: MemberFields = {
    family: "",
    given: "",
    birthDate: "",
    gender: "",
    providerPatientId: "",
    memberId: "",
    payor: {},
    ...attestation,
  };
  const full = member(
    "Elena",
    "Marquez",
    "female",
    "1979-03-14",
    "PAT-1",
    "LHP-1",
  );

  it("counts the empty fields of the form", () => {
    expect(emptyFieldCount(buildMemberBlock(empty))).toBe(9);
    expect(emptyFieldCount(buildMemberBlock(full))).toBe(0);
    expect(
      emptyFieldCount(
        buildMemberBlock({ ...full, payor: { identifier: payor.identifier } }),
      ),
    ).toBe(1);
  });

  it("labels a member by its name", () => {
    const label = (fields: Partial<MemberFields>) =>
      memberLabel(buildMemberBlock({ ...empty, ...fields }));
    expect(label({ family: "Marquez", given: "Elena" })).toBe("Marquez, Elena");
    expect(label({ family: "Marquez" })).toBe("Marquez");
    expect(label({ given: "Elena" })).toBe("Elena");
    expect(label({})).toBe("(no name)");
  });

  it("summarizes the members of a request", () => {
    const block = (family: string) => buildMemberBlock({ ...empty, family });
    expect(requestSummary([block("Marquez")])).toBe("1 member: Marquez");
    expect(requestSummary([block("Marquez"), block("Okafor")])).toBe(
      "2 members: Marquez, Okafor",
    );
    expect(requestSummary([block("Marquez"), block("")])).toBe(
      "2 members: Marquez, (no name)",
    );
  });

  it("accepts only a block with patient, coverage and consent objects", () => {
    expect(isMemberBlock(buildMemberBlock(empty))).toBe(true);
    expect(isMemberBlock({ patient: {}, coverage: {} })).toBe(false);
    expect(isMemberBlock(null)).toBe(false);
  });
});

describe("a block with odd JSON values", () => {
  const patients: unknown[] = [
    { name: [{ given: "Elena" }] },
    { name: [{ given: 5 }] },
    { name: [{ given: {} }] },
    { name: [{ given: [1, "A", null] }] },
    { name: "x" },
    { name: [null] },
    { name: {} },
    { name: [{ family: 5 }] },
    { identifier: {} },
    { identifier: "x" },
    { identifier: [null] },
    { identifier: ["x"] },
    { birthDate: 5, gender: {} },
    null,
    [],
  ];
  const coverages: unknown[] = [
    { payor: "x" },
    { payor: [null] },
    { payor: ["x"] },
    { payor: [{ identifier: "x" }] },
    { payor: {} },
    { subscriberId: 5 },
    { payor: [{ identifier: { value: {} }, display: {} }] },
    { payor: [{ identifier: { system: 5, value: "V" } }] },
  ];
  const consents: unknown[] = [
    { performer: "x" },
    { performer: [null] },
    { performer: [{ identifier: "x" }] },
    { organization: {} },
    { dateTime: 5 },
    { provision: "x" },
  ];
  const blocks = [
    ...patients.map((patient) => ({ patient, coverage: {}, consent: {} })),
    ...coverages.map((coverage) => ({ patient: {}, coverage, consent: {} })),
    ...consents.map((consent) => ({ patient: {}, coverage: {}, consent })),
  ] as unknown as MemberBlock[];

  it.each(blocks.map((block) => [JSON.stringify(block), block] as const))(
    "does not throw for %s",
    (_name, block) => {
      expect(isMemberBlock(block)).toBe(true);
      const fields = fieldsFromBlock(block);
      for (const [key, value] of Object.entries(fields)) {
        if (key !== "payor") expect(typeof value).toBe("string");
      }
      expect(typeof fields.payor).toBe("object");
      expect(fields.payor).not.toBeNull();
      expect(Array.isArray(fields.payor)).toBe(false);
      for (const value of [
        fields.payor.display,
        fields.payor.identifier?.system,
        fields.payor.identifier?.value,
      ]) {
        expect(["string", "undefined"]).toContain(typeof value);
      }
      expect(() => applyFields(block, fields)).not.toThrow();
      expect(() =>
        applyFields(block, { ...fields, family: "Changed", memberId: "M-1" }),
      ).not.toThrow();
      expect(() => buildMatchRequest([block])).not.toThrow();
      expect(() => emptyFieldCount(block)).not.toThrow();
      expect(() => memberLabel(block)).not.toThrow();
      expect(() => requestSummary([block])).not.toThrow();
    },
  );

  it("reads only the string values of the payor", () => {
    const read = (payorEntry: unknown) =>
      fieldsFromBlock({
        patient: {},
        coverage: { payor: [payorEntry] },
        consent: {},
      } as unknown as MemberBlock).payor;
    expect(read({ identifier: { value: {} }, display: {} })).toEqual({});
    expect(read({ identifier: { system: 5, value: "V" } })).toEqual({
      identifier: { value: "V" },
    });
    expect(
      read({ identifier: { system: "S", value: "V" }, display: "D" }),
    ).toEqual({ identifier: { system: "S", value: "V" }, display: "D" });
  });

  it("sends an odd payor unchanged and keeps it on an edit of another field", () => {
    const odd = [{ identifier: { system: 5, value: {} }, display: {} }];
    const block = {
      patient: {},
      coverage: { payor: odd },
      consent: {},
    } as unknown as MemberBlock;
    const sent = buildMatchRequest([block]).parameter?.[0].part?.[1].resource;
    expect((sent as Coverage).payor).toEqual(odd);
    const edited = applyFields(block, {
      ...fieldsFromBlock(block),
      memberId: "M-1",
    });
    expect(edited.coverage.payor).toEqual(odd);
  });

  it("reads the string entries of given and joins them with a space", () => {
    const block = {
      patient: { name: [{ given: [1, "A", null, "B"] }] },
      coverage: {},
      consent: {},
    } as unknown as MemberBlock;
    expect(fieldsFromBlock(block).given).toBe("A B");
  });

  it("reads given [1, A, null] as A", () => {
    const block = {
      patient: { name: [{ given: [1, "A", null] }] },
      coverage: {},
      consent: {},
    } as unknown as MemberBlock;
    expect(fieldsFromBlock(block).given).toBe("A");
  });

  it("sends a given that is a string unchanged and keeps it on an edit of another field", () => {
    const block = {
      patient: { name: [{ given: "Elena" }] },
      coverage: {},
      consent: {},
    } as unknown as MemberBlock;
    const sent = buildMatchRequest([block]).parameter?.[0].part?.[0].resource;
    expect((sent as Patient).name?.[0].given).toBe("Elena");

    const edited = applyFields(block, {
      ...fieldsFromBlock(block),
      family: "Marquez",
    });
    expect(edited.patient.name?.[0]).toEqual({
      given: "Elena",
      family: "Marquez",
    });
  });
});

describe("missingElements", () => {
  const complete: MemberFields = {
    family: "Marquez",
    given: "Elena",
    birthDate: "1979-03-14",
    gender: "female",
    providerPatientId: "",
    memberId: "LHP-1",
    payor: { display: "Payer" },
    practitionerNpi: "1234567893",
    organizationNpi: "",
    attestedOn: "2026-12-01",
  };
  const paths = (block: MemberBlock) =>
    missingElements(block).map(({ path }) => path);
  const raw = (patient: object, coverage: object, consent: object) =>
    ({ patient, coverage, consent }) as unknown as MemberBlock;
  const full = {
    patient: {
      name: [{ family: "A", given: ["B"] }],
      birthDate: "2000-01-01",
      gender: "male",
    },
    coverage: { subscriberId: "1", payor: [{ display: "P" }] },
    consent: { performer: [{ display: "D" }], dateTime: "2026-12-01" },
  };
  const without = (
    part: "patient" | "coverage" | "consent",
    member: string,
  ): MemberBlock => {
    const { [member]: _removed, ...rest } = full[part] as Record<
      string,
      unknown
    >;
    return { ...full, [part]: rest } as unknown as MemberBlock;
  };

  it("gives none for a complete block", () => {
    expect(paths(buildMemberBlock(complete))).toEqual([]);
  });

  it("gives exactly the seven elements for the empty block", () => {
    expect(
      paths(
        buildMemberBlock({
          ...complete,
          family: "",
          given: "",
          birthDate: "",
          gender: "",
          memberId: "",
          payor: {},
          practitionerNpi: "",
          attestedOn: "",
        }),
      ),
    ).toEqual([
      "Patient.name",
      "Patient.birthDate",
      "Patient.gender",
      "Coverage.payor",
      "Coverage.subscriberId",
      "Consent.performer",
      "Consent.dateTime",
    ]);
  });

  it("gives one Patient.name item when both names are empty", () => {
    expect(
      paths(buildMemberBlock({ ...complete, family: "", given: "" })),
    ).toEqual(["Patient.name"]);
  });

  it("gives the family or the given alone", () => {
    expect(paths(buildMemberBlock({ ...complete, family: "" }))).toEqual([
      "Patient.name.family",
    ]);
    expect(paths(buildMemberBlock({ ...complete, given: "" }))).toEqual([
      "Patient.name.given",
    ]);
  });

  it("treats a name that holds only a use as no name", () => {
    const block = raw(
      { ...full.patient, name: [{ use: "official" }] },
      full.coverage,
      full.consent,
    );
    expect(paths(block)).toEqual(["Patient.name"]);
  });

  it("gives each rule alone", () => {
    expect(paths(without("patient", "birthDate"))).toEqual([
      "Patient.birthDate",
    ]);
    expect(paths(without("patient", "gender"))).toEqual(["Patient.gender"]);
    expect(paths(without("coverage", "payor"))).toEqual(["Coverage.payor"]);
    expect(paths(without("coverage", "subscriberId"))).toEqual([
      "Coverage.subscriberId",
    ]);
    expect(paths(without("consent", "performer"))).toEqual([
      "Consent.performer",
    ]);
    expect(paths(without("consent", "dateTime"))).toEqual(["Consent.dateTime"]);
  });

  it("passes the gender rule with the birth sex extension", () => {
    const block = raw(
      {
        ...full.patient,
        gender: undefined,
        extension: [
          {
            url: "http://hl7.org/fhir/us/core/StructureDefinition/us-core-birthsex",
            valueCode: "F",
          },
        ],
      },
      full.coverage,
      full.consent,
    );
    expect(paths(block)).toEqual([]);
  });

  it("passes the subscriberId rule with an MB identifier", () => {
    const block = raw(
      full.patient,
      {
        payor: full.coverage.payor,
        identifier: [
          {
            type: {
              coding: [
                {
                  system: "http://terminology.hl7.org/CodeSystem/v2-0203",
                  code: "MB",
                },
              ],
            },
            value: "1",
          },
        ],
      },
      full.consent,
    );
    expect(paths(block)).toEqual([]);
  });

  it("passes the payor rule with a bare reference or a bare display", () => {
    for (const payor of [
      [{ reference: "Organization/x" }],
      [{ display: "Payer" }],
    ]) {
      expect(
        paths(raw(full.patient, { ...full.coverage, payor }, full.consent)),
      ).toEqual([]);
    }
    expect(
      paths(raw(full.patient, { ...full.coverage, payor: [{}] }, full.consent)),
    ).toEqual(["Coverage.payor"]);
  });

  it("passes the performer rule with any performer that has content", () => {
    expect(
      paths(
        raw(full.patient, full.coverage, {
          ...full.consent,
          performer: [{ reference: "Practitioner/x" }],
        }),
      ),
    ).toEqual([]);
  });

  it("gives none for a block from a server with complete input", () => {
    const block = blockFromServer(
      {
        resourceType: "Patient",
        id: "p1",
        name: [{ family: "Marquez", given: ["Elena"] }],
        birthDate: "1979-03-14",
        gender: "female",
      },
      {
        resourceType: "Coverage",
        status: "active",
        subscriberId: "LHP-1",
        beneficiary: { reference: "Patient/p1" },
        payor: [{ display: "Payer" }],
      },
      {
        practitionerNpi: "1234567893",
        organizationNpi: "1234567801",
        attestedOn: "2026-12-01",
      },
    );
    expect(paths(block)).toEqual([]);
  });

  it("gives sentences that state the missing element and the profile", () => {
    const [birth] = missingElements(without("patient", "birthDate"));
    expect(birth).toMatchObject({
      part: "MemberPatient",
      path: "Patient.birthDate",
      profile: "HRex Patient Demographics",
      message:
        "Patient.birthDate is missing. The HRex Patient Demographics profile requires it.",
    });
    expect(missingElements(without("patient", "gender"))[0].message).toBe(
      "Patient.gender is missing. The HRex Patient Demographics profile requires it, or the us-core-birthsex extension.",
    );
    expect(
      missingElements(without("coverage", "subscriberId"))[0].message,
    ).toBe(
      "Coverage.subscriberId is missing. The HRex Coverage profile requires it, or a Coverage.identifier of type MB.",
    );
  });

  it("gives Patient.name.family for a second name entry with no family", () => {
    const block = raw(
      {
        ...full.patient,
        name: [{ family: "A", given: ["B"] }, { given: ["C"] }],
      },
      full.coverage,
      full.consent,
    );
    expect(paths(block)).toEqual(["Patient.name.family"]);
  });

  it("does not throw for odd stored JSON and still gives a list", () => {
    const oddBlock = (patient: unknown, coverage: unknown, consent: unknown) =>
      ({ patient, coverage, consent }) as unknown as MemberBlock;
    const odd = [
      oddBlock(null, null, null),
      raw([], [], []),
      oddBlock("x", "y", "z"),
      oddBlock(1, 2, 3),
      raw(
        { name: "Marquez", birthDate: 1, gender: [], extension: "e" },
        { payor: "P", subscriberId: {}, identifier: [null, 1, { type: [] }] },
        { performer: {}, dateTime: [] },
      ),
    ];
    for (const block of odd) {
      expect(Array.isArray(missingElements(block))).toBe(true);
    }
    expect(paths(odd[0])).toContain("Patient.name");
  });

  it("names the count in the singular and the plural", () => {
    expect(missingCountText(1)).toBe("1 required element missing");
    expect(missingCountText(3)).toBe("3 required elements missing");
  });
});
