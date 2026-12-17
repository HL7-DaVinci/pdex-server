import type {
  Coding,
  Group,
  GroupCharacteristic,
  Identifier,
  Reference,
} from "fhir/r4";

/** `system|code` or `system|value`, the form of a FHIR token search. */
export function tokenText(token: Coding | Identifier): string {
  const value = "value" in token ? token.value : (token as Coding).code;
  return token.system ? `${token.system}|${value ?? ""}` : (value ?? "");
}

export function codesText(concept?: { coding?: Coding[] }): string[] {
  return (concept?.coding ?? []).map(tokenText);
}

export function lastPathPart(url: string): string {
  return url.split("/").pop() ?? url;
}

/** The reference string, else the identifier token, else the display. */
export function referenceText(reference?: Reference): string {
  if (!reference) return "";
  if (reference.reference) return reference.reference;
  if (reference.identifier) return tokenText(reference.identifier);
  return reference.display ?? "";
}

export function characteristicValue(characteristic: GroupCharacteristic) {
  const {
    valueCodeableConcept,
    valueBoolean,
    valueQuantity,
    valueRange,
    valueReference,
  } = characteristic;
  if (valueCodeableConcept) return codesText(valueCodeableConcept).join(", ");
  if (valueBoolean !== undefined) return String(valueBoolean);
  if (valueQuantity) {
    return `${valueQuantity.value ?? ""} ${valueQuantity.unit ?? valueQuantity.code ?? ""}`.trim();
  }
  if (valueRange) {
    return `${valueRange.low?.value ?? ""} to ${valueRange.high?.value ?? ""}`;
  }
  return referenceText(valueReference);
}

export type GroupMember = NonNullable<Group["member"]>[number];

/** Each extension of `member.entity` as its URL last part and its reference. */
export function memberExtensions(member: GroupMember): string[] {
  return (member.entity.extension ?? []).map(
    (extension) =>
      `${lastPathPart(extension.url)}: ${referenceText(extension.valueReference)}`,
  );
}
