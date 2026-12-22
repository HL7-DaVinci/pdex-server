import type { Group } from "fhir/r4";
import {
  isRelativeReference,
  localDateString,
  referenceParts,
} from "@/lib/member-record";

// No version, because the list search and the match do not find a versioned one
export const TREATMENT_RELATIONSHIP_PROFILE =
  "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-treatment-relationship";

const MEMBER_SYSTEM =
  "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/PdexMemberAttributionCS";
const MEMBER_CODE = "pdex-member";

type ListMembers = NonNullable<Group["member"]>;

// FHIR JSON has no empty arrays
function withMembers(group: Group, members: ListMembers): Group {
  const { member: _member, ...rest } = group;
  return {
    ...rest,
    quantity: members.length,
    ...(members.length > 0 && { member: members }),
  };
}

export function newList(
  payer: string,
  patient: string,
  provider: string,
  now: Date,
): Group {
  return {
    resourceType: "Group",
    meta: { profile: [TREATMENT_RELATIONSHIP_PROFILE] },
    active: true,
    type: "practitioner",
    actual: true,
    quantity: 1,
    managingEntity: { reference: payer },
    characteristic: [
      {
        code: {
          coding: [
            {
              system: MEMBER_SYSTEM,
              code: MEMBER_CODE,
              display: "PDex Member",
            },
          ],
        },
        valueReference: { reference: patient },
        exclude: false,
        period: { start: localDateString(now) },
      },
    ],
    member: [{ entity: { reference: provider }, inactive: false }],
  };
}

/** The reference of the `pdex-member` characteristic of the list. */
export function listMember(group: Group): string | undefined {
  return group.characteristic?.find((characteristic) =>
    characteristic.code?.coding?.some(
      (coding) =>
        coding.system === MEMBER_SYSTEM && coding.code === MEMBER_CODE,
    ),
  )?.valueReference?.reference;
}

// The match reads relative references only, so another form does not count as listed
export function listedProviders(group: Group): string[] {
  return (group.member ?? []).flatMap((member) => {
    const reference = member.entity?.reference;
    if (!reference || !isRelativeReference(reference)) return [];
    const parts = referenceParts(reference);
    return parts ? [`${parts.type}/${parts.id}`] : [];
  });
}

export function addProvider(group: Group, reference: string): Group {
  return withMembers(group, [
    ...(group.member ?? []),
    { entity: { reference }, inactive: false },
  ]);
}

export function setInactive(
  group: Group,
  index: number,
  inactive: boolean,
): Group {
  return withMembers(
    group,
    (group.member ?? []).map((member, at) =>
      at === index ? { ...member, inactive } : member,
    ),
  );
}

export function removeProvider(group: Group, index: number): Group {
  return withMembers(
    group,
    (group.member ?? []).filter((_member, at) => at !== index),
  );
}
