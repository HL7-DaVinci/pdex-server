import type {
  Condition,
  Coverage,
  Encounter,
  FhirResource,
  MedicationDispense,
  MedicationRequest,
  Provenance,
  Reference,
} from "fhir/r4";
import { type ReactNode, useState } from "react";
import { ClinicalTable } from "@/components/clinical-table";
import { QueryError } from "@/components/query-error";
import { TablePagination } from "@/components/table-pagination";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePagedSearch } from "@/hooks/use-paged-search";
import { formatClinicalDate } from "@/lib/clinical-formatters";
import {
  codedText,
  coveragePlanName,
  formatPeriod,
  sourcesOf,
} from "@/lib/member-record";
import { ResourceRef } from "./fhir-details";
import { RecordSourceCell, ReferenceName } from "./record-source";

interface RecordTableProps<T extends FhirResource> {
  memberId: string;
  resourceType: T["resourceType"];
  params?: Record<string, string>;
  title?: string;
  emptyMessage: string;
  columns: { header: string; accessor: (row: T) => ReactNode }[];
}

function RecordTable<T extends FhirResource>({
  memberId,
  resourceType,
  params,
  title,
  emptyMessage,
  columns,
}: RecordTableProps<T>) {
  // The scope of the member can lack Provenance, and the server then answers 403
  const [sourcesAvailable, setSourcesAvailable] = useState(true);
  const { records, included, total, isLoading, isError, error, pagination } =
    usePagedSearch<T>(
      resourceType,
      {
        ...params,
        patient: memberId,
        ...(sourcesAvailable && { _revinclude: "Provenance:target" }),
      },
      // The page deals with that 403 by a search with no _revinclude
      sourcesAvailable ? { meta: { handledErrors: [403] } } : undefined,
    );

  const refusedSources = isError && error?.status === 403 && sourcesAvailable;
  if (refusedSources) setSourcesAvailable(false);

  if (isError && !refusedSources) {
    return <QueryError error={error} fallback="Failed to load records" />;
  }

  return (
    <section className="space-y-2">
      {title && (
        <h3 className="text-base font-semibold">
          {title}
          {!isLoading && (
            <span className="ml-2 text-sm font-normal text-muted-foreground">
              (<span className="tabular">{total ?? records.length}</span>)
            </span>
          )}
        </h3>
      )}
      <ClinicalTable
        loading={isLoading}
        keyExtractor={(row, index) => row.id ?? index}
        columns={[
          {
            header: "ID",
            accessor: (row) => <ResourceRef resource={row} idOnly />,
          },
          ...columns,
          {
            header: "Source",
            accessor: (row) => (
              <RecordSourceCell
                sources={sourcesOf(
                  row,
                  included.filter(
                    (resource): resource is Provenance =>
                      resource.resourceType === "Provenance",
                  ),
                )}
                available={sourcesAvailable}
              />
            ),
          },
        ]}
        data={records}
        emptyMessage={emptyMessage}
      />
      <TablePagination {...pagination} />
    </section>
  );
}

function medicationName(
  concept: Parameters<typeof codedText>[0],
  reference: Reference | undefined,
): ReactNode {
  return concept ? codedText(concept) : <ReferenceName reference={reference} />;
}

const TABS: {
  value: string;
  label: string;
  content: (id: string) => ReactNode;
}[] = [
  {
    value: "coverage",
    label: "Coverage",
    content: (memberId) => (
      <RecordTable<Coverage>
        memberId={memberId}
        resourceType="Coverage"
        emptyMessage="No coverage found."
        columns={[
          {
            header: "Plan",
            accessor: coveragePlanName,
          },
          {
            header: "Payer",
            accessor: (c) => <ReferenceName reference={c.payor?.[0]} />,
          },
          {
            header: "Member ID",
            accessor: (c) => c.subscriberId ?? c.identifier?.[0]?.value ?? "",
          },
          {
            header: "Period",
            accessor: (c) => formatPeriod(c.period),
          },
          { header: "Status", accessor: (c) => c.status },
        ]}
      />
    ),
  },
  {
    value: "visits",
    label: "Visits",
    content: (memberId) => (
      <RecordTable<Encounter>
        memberId={memberId}
        resourceType="Encounter"
        params={{ _sort: "-date" }}
        emptyMessage="No visits found."
        columns={[
          {
            header: "Date",
            accessor: (e) => formatClinicalDate(e.period?.start),
          },
          {
            header: "Type",
            accessor: (e) => codedText(e.type?.[0]),
          },
          {
            header: "Provider",
            accessor: (e) => (
              <ReferenceName
                reference={e.serviceProvider ?? e.participant?.[0]?.individual}
              />
            ),
          },
          { header: "Status", accessor: (e) => e.status },
        ]}
      />
    ),
  },
  {
    value: "conditions",
    label: "Conditions",
    content: (memberId) => (
      <RecordTable<Condition>
        memberId={memberId}
        resourceType="Condition"
        emptyMessage="No conditions found."
        columns={[
          {
            header: "Condition",
            accessor: (c) => codedText(c.code),
          },
          {
            header: "Status",
            accessor: (c) =>
              c.clinicalStatus?.coding?.[0]?.code || c.clinicalStatus?.text,
          },
          {
            header: "Verification",
            accessor: (c) =>
              c.verificationStatus?.coding?.[0]?.code ||
              c.verificationStatus?.text,
          },
          {
            header: "Date",
            accessor: (c) =>
              formatClinicalDate(c.onsetDateTime ?? c.recordedDate),
          },
        ]}
      />
    ),
  },
  {
    value: "medications",
    label: "Medications",
    content: (memberId) => (
      <div className="space-y-6">
        <RecordTable<MedicationRequest>
          memberId={memberId}
          resourceType="MedicationRequest"
          title="Prescribed"
          emptyMessage="No prescriptions found."
          columns={[
            {
              header: "Medication",
              accessor: (m) =>
                medicationName(
                  m.medicationCodeableConcept,
                  m.medicationReference,
                ),
            },
            { header: "Status", accessor: (m) => m.status },
            {
              header: "Date",
              accessor: (m) => formatClinicalDate(m.authoredOn),
            },
          ]}
        />
        <RecordTable<MedicationDispense>
          memberId={memberId}
          resourceType="MedicationDispense"
          title="Dispensed"
          emptyMessage="No dispenses found."
          columns={[
            {
              header: "Medication",
              accessor: (m) =>
                medicationName(
                  m.medicationCodeableConcept,
                  m.medicationReference,
                ),
            },
            { header: "Status", accessor: (m) => m.status },
            {
              header: "Date",
              accessor: (m) =>
                formatClinicalDate(m.whenHandedOver ?? m.whenPrepared),
            },
          ]}
        />
      </div>
    ),
  },
];

export function PatientRecord({ memberId }: { memberId: string }) {
  return (
    <div className="p-6 space-y-4">
      <h2 className="text-base font-semibold">Patient record</h2>
      <Tabs defaultValue="coverage">
        <TabsList>
          {TABS.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value}>
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {TABS.map((tab) => (
          <TabsContent key={tab.value} value={tab.value} className="pt-2">
            {tab.content(memberId)}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
