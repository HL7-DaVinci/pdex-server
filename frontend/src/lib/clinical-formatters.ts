import type { CodeableConcept, HumanName } from "fhir/r4";

/**
 * The official name, else the usual one, else the first. Without `text`, the
 * given names come before the family name.
 */
export function nameText(names?: HumanName[]): string | undefined {
  const name =
    names?.find((n) => n.use === "official") ??
    names?.find((n) => n.use === "usual") ??
    names?.[0];
  if (!name) return undefined;
  return (
    name.text ||
    [...(name.given ?? []), name.family].filter(Boolean).join(" ") ||
    undefined
  );
}

export function formatPatientName(names?: HumanName[]): string {
  return nameText(names) ?? "Unknown";
}

/**
 * Format a date string for clinical display (MM/DD/YYYY).
 * Handles FHIR date formats: YYYY, YYYY-MM, YYYY-MM-DD, and full dateTime.
 */
export function formatClinicalDate(dateStr?: string): string {
  if (!dateStr) return "";

  // Handle partial dates
  if (/^\d{4}$/.test(dateStr)) return dateStr;
  if (/^\d{4}-\d{2}$/.test(dateStr)) {
    const [year, month] = dateStr.split("-");
    return `${month}/${year}`;
  }

  // new Date("YYYY-MM-DD") is midnight UTC, which is the day before in a time zone west of UTC
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [year, month, day] = dateStr.split("-");
    return `${month}/${day}/${year}`;
  }

  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return dateStr;

  return date.toLocaleDateString("en-US", {
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
  });
}

/**
 * Format a FHIR instant as a local date and time with the time zone.
 */
export function formatInstant(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-US", {
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  });
}

/**
 * Format a CodeableConcept for display.
 * Prefers text, then first coding display, then first coding code.
 */
export function formatCodeableConcept(concept?: CodeableConcept): string {
  if (!concept) return "";
  if (concept.text) return concept.text;
  if (concept.coding?.length) {
    return concept.coding[0].display ?? concept.coding[0].code ?? "";
  }
  return "";
}
