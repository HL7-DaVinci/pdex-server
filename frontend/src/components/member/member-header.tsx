import type { Coverage, Reference } from "fhir/r4";
import { useId } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { usePatient } from "@/hooks/use-clinical-api";
import { nameText } from "@/hooks/use-member-api";
import { formatClinicalDate } from "@/lib/clinical-formatters";
import { planMemberId } from "@/lib/member-record";
import { ResourceRef } from "./fhir-details";
import { ReferenceName } from "./record-source";

export function MemberHeader({
  memberId,
  coverages,
  plans,
  plan,
  onPlanChange,
}: {
  memberId: string;
  coverages: Coverage[];
  plans: Reference[];
  plan: Reference | null;
  onPlanChange: (reference: string) => void;
}) {
  const { data: patient } = usePatient(memberId);
  const planId = useId();
  if (!patient) return null;

  const identifier =
    patient.identifier?.find((id) =>
      id.type?.coding?.some((coding) => coding.code === "MB"),
    ) ?? patient.identifier?.[0];
  const memberNumber =
    planMemberId(coverages, plan ?? undefined) ?? identifier?.value;
  const dob = formatClinicalDate(patient.birthDate);

  return (
    <div className="p-4 bg-card border-b">
      <h1 className="text-lg font-semibold truncate">
        {nameText(
          patient.name?.find((name) => name.use === "official") ??
            patient.name?.[0],
        ) ?? "Unknown"}
      </h1>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground mt-0.5">
        {dob && <span>Date of birth: {dob}</span>}
        {memberNumber && (
          <span>
            Member ID: <span className="tabular">{memberNumber}</span>
          </span>
        )}
        {plan?.reference ? (
          <span className="flex items-center gap-2">
            <label htmlFor={planId}>Health plan</label>
            <Select value={plan.reference} onValueChange={onPlanChange}>
              <SelectTrigger id={planId} size="sm" className="w-auto">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {plans.map((option) => (
                  <SelectItem
                    key={option.reference}
                    value={option.reference as string}
                  >
                    <ReferenceName reference={option} />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </span>
        ) : (
          <span>Health plan: none on record</span>
        )}
        <ResourceRef resource={patient} />
      </div>
    </div>
  );
}
