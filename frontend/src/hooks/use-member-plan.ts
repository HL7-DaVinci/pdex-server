import { getRouteApi, useNavigate } from "@tanstack/react-router";
import type { Coverage, Reference } from "fhir/r4";
import { planOptions, selectedPlan } from "@/lib/member-record";
import type { FhirError } from "./use-fhir-api";
import { useMemberCoverages } from "./use-member-api";

const patientRoute = getRouteApi("/patient");

export function useMemberPlan(memberId: string): {
  coverages: Coverage[];
  plans: Reference[];
  plan: Reference | null;
  setPlan: (reference: string) => void;
  isSuccess: boolean;
  error: FhirError | null;
} {
  const { data, isSuccess, error } = useMemberCoverages(memberId);
  const { plan: wanted } = patientRoute.useSearch();
  const navigate = useNavigate();

  const coverages = data ?? [];
  const plans = planOptions(coverages);
  return {
    coverages,
    plans,
    plan: selectedPlan(plans, wanted) ?? null,
    setPlan: (reference) =>
      void navigate({
        to: ".",
        search: (previous) => ({ ...previous, plan: reference }),
        replace: true,
      }),
    isSuccess,
    error,
  };
}
