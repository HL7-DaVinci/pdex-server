import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import type { Patient } from "fhir/r4";
import { useMemo, useState } from "react";
import { ClinicalTable } from "@/components/clinical-table";
import { PatientSearch } from "@/components/patient-search";
import { QueryError } from "@/components/query-error";
import {
  OpenB2bStart,
  OpenPatientPicker,
  ScenarioChooser,
} from "@/components/scenario-chooser";
import { useSignInRequired } from "@/components/sign-in-gate";
import { useSignInStatus } from "@/components/sign-in-section";
import { TablePagination } from "@/components/table-pagination";
import { useFhirServer } from "@/hooks/use-fhir-server";
import { useB2bScenario, useMemberId } from "@/hooks/use-member";
import { usePagedSearch } from "@/hooks/use-paged-search";
import {
  calculateAge,
  formatClinicalDate,
  formatPatientName,
  getPrimaryIdentifier,
} from "@/lib/clinical-formatters";

export const Route = createFileRoute("/")({
  component: StartPage,
});

function StartPage() {
  const { serverUrl } = useFhirServer();
  const { memberId, isLoading } = useMemberId();
  const { active: provider } = useB2bScenario("provider");
  const { active: payer } = useB2bScenario("payer");
  const { query: statusQuery } = useSignInStatus(serverUrl);
  // After a sign-out, the router shows this route before the gate shows the
  // sign-in page, and the list must not send a request with no token
  const signInRequired = useSignInRequired();

  if (isLoading || signInRequired !== false) return null;
  if (memberId) return <Navigate to="/patient" replace />;
  if (provider) return <Navigate to="/provider" replace />;
  if (payer) return <Navigate to="/payer" replace />;

  if (statusQuery.data?.signedIn) {
    // A page link belongs to one server, so the key starts the list at page 1
    // with no filter when the server changes
    return <PatientList key={serverUrl} />;
  }

  return (
    <div className="p-6 space-y-3 max-w-xl">
      <h2 className="text-base font-semibold">Scenario</h2>
      <p className="text-sm text-muted-foreground">
        This FHIR server did not answer 401, so the app starts no sign-in.
      </p>
      <ScenarioChooser
        provider={<OpenB2bStart scenario="provider" />}
        payer={<OpenB2bStart scenario="payer" />}
      >
        <OpenPatientPicker key={serverUrl} />
      </ScenarioChooser>
    </div>
  );
}

function PatientList() {
  const [filters, setFilters] = useState<Record<string, string | undefined>>(
    {},
  );

  const params = useMemo(() => {
    const values: Record<string, string> = { _sort: "-_lastUpdated" };
    for (const [name, value] of Object.entries(filters)) {
      if (value) values[name] = value;
    }
    return values;
  }, [filters]);

  const {
    records: patients,
    total,
    isLoading,
    isError,
    error,
    pagination,
  } = usePagedSearch<Patient>("Patient", params);

  return (
    <div className="p-6 space-y-6">
      <section>
        <h2 className="text-base font-semibold">Patient Search</h2>
        <p className="text-sm text-muted-foreground mt-0.5 mb-3">
          Search for patients by name, date of birth, or identifier
        </p>
        <PatientSearch onSearch={setFilters} />
      </section>

      {isError && (
        <QueryError error={error} fallback="Failed to search patients" />
      )}

      {!isError && (
        <section className="border-t pt-4">
          <h2 className="text-base font-semibold mb-3">
            Results
            {!isLoading && total !== undefined && (
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                (<span className="tabular">{total}</span> found)
              </span>
            )}
          </h2>
          <ClinicalTable
            loading={isLoading}
            keyExtractor={(p) => p.id ?? ""}
            columns={[
              {
                header: "Name",
                accessor: (p) => (
                  <Link
                    to="/patients/$patientId"
                    params={{ patientId: p.id ?? "" }}
                    className="font-medium text-primary hover:underline"
                  >
                    {formatPatientName(p.name)}
                  </Link>
                ),
              },
              {
                header: "DOB",
                accessor: (p) => formatClinicalDate(p.birthDate),
              },
              {
                header: "Age",
                accessor: (p) => calculateAge(p.birthDate),
              },
              {
                header: "Gender",
                accessor: (p) => (
                  <span className="capitalize">{p.gender ?? ""}</span>
                ),
              },
              {
                header: "Identifier",
                accessor: (p) => getPrimaryIdentifier(p.identifier) ?? "",
                className: "font-mono text-xs",
              },
              {
                header: "Last Updated",
                accessor: (p) => formatClinicalDate(p.meta?.lastUpdated),
              },
            ]}
            data={patients}
            emptyMessage="No patients found."
          />
          <TablePagination {...pagination} />
        </section>
      )}
    </div>
  );
}
