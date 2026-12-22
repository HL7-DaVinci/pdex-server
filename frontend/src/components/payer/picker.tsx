import type {
  FhirResource,
  Group,
  Patient,
  Practitioner,
  PractitionerRole,
} from "fhir/r4";
import type { ReactNode } from "react";
import { ClinicalTable } from "@/components/clinical-table";
import { ReferenceName } from "@/components/member/record-source";
import { QueryError } from "@/components/query-error";
import { TablePagination } from "@/components/table-pagination";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePagedSearch } from "@/hooks/use-paged-search";
import { npiText, useListed } from "@/hooks/use-treatment-lists";
import { formatPatientName } from "@/lib/clinical-formatters";

const ALL: Record<string, string> = {};
const ROLES_WITH_CLINICIAN = { _include: "PractitionerRole:practitioner" };

export function PickerDialog({
  title,
  description,
  onClose,
  children,
}: {
  title: string;
  description: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] w-full overflow-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="break-all">
            {description}
          </DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

interface PickerTableProps<
  T extends Patient | Practitioner | PractitionerRole,
> {
  type: T["resourceType"];
  columns: {
    header: string;
    accessor: (row: T) => ReactNode;
    className?: string;
  }[];
  label: string;
  onPick: (reference: string) => void;
  disabled?: boolean;
  params?: Record<string, string>;
  isListed?: (row: T, included: FhirResource[]) => boolean;
}

function PickerTable<T extends Patient | Practitioner | PractitionerRole>({
  type,
  columns,
  label,
  onPick,
  disabled,
  params = ALL,
  isListed,
}: PickerTableProps<T>) {
  const { records, included, isLoading, isError, error, pagination } =
    usePagedSearch<T>(type, params);
  if (isError) {
    return (
      <QueryError
        error={error}
        fallback={`Failed to search ${type} resources`}
      />
    );
  }
  return (
    <div>
      <ClinicalTable
        loading={isLoading}
        data={records}
        keyExtractor={(row, index) => row.id ?? index}
        emptyMessage={`No ${type} resources found.`}
        columns={[
          ...columns,
          {
            header: type,
            accessor: (row) => (
              <span className="font-mono text-xs break-all">
                {`${type}/${row.id}`}
              </span>
            ),
          },
          {
            header: "Actions",
            hideHeader: true,
            accessor: (row) => {
              const reference = `${type}/${row.id}`;
              return isListed?.(row, included) ? (
                <span className="text-xs text-muted-foreground">
                  In the list
                </span>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`${label} ${reference}`}
                  disabled={disabled}
                  onClick={() => onPick(reference)}
                >
                  {label}
                </Button>
              );
            },
          },
        ]}
      />
      <TablePagination {...pagination} />
    </div>
  );
}

export function PatientPickerTable({
  onPick,
  disabled,
}: {
  onPick: (reference: string) => void;
  disabled: boolean;
}) {
  return (
    <PickerTable<Patient>
      type="Patient"
      columns={[
        {
          header: "Name",
          accessor: (patient) => formatPatientName(patient.name),
          className: "break-words",
        },
      ]}
      label="Select patient"
      onPick={onPick}
      disabled={disabled}
    />
  );
}

interface ProviderPick {
  /** The label of the button of each row. */
  action: string;
  onPick: (reference: string) => void;
}

type ProviderTableProps = ProviderPick & {
  listed: ReturnType<typeof useListed>;
};

function RoleTable({
  action,
  onPick,
  listed,
  params,
}: ProviderTableProps & { params: Record<string, string> }) {
  return (
    <PickerTable<PractitionerRole>
      type="PractitionerRole"
      params={params}
      columns={[
        {
          header: "Practitioner",
          accessor: (role) => <ReferenceName reference={role.practitioner} />,
          className: "break-words",
        },
        {
          header: "Organization",
          accessor: (role) => <ReferenceName reference={role.organization} />,
          className: "break-words",
        },
      ]}
      label={action}
      onPick={onPick}
      disabled={listed.isLoading}
      isListed={listed.isListed}
    />
  );
}

function PractitionerTable({ action, onPick, listed }: ProviderTableProps) {
  return (
    <PickerTable<Practitioner>
      type="Practitioner"
      columns={[
        {
          header: "Name",
          accessor: (practitioner) => formatPatientName(practitioner.name),
          className: "break-words",
        },
        {
          header: "NPI",
          accessor: (practitioner) => npiText(practitioner),
          className: "font-mono text-xs",
        },
      ]}
      label={action}
      onPick={onPick}
      disabled={listed.isLoading}
      isListed={listed.isListed}
    />
  );
}

export function ProviderPickerTables({
  list,
  ...pick
}: ProviderPick & { list?: Group }) {
  const listed = useListed(list);
  return (
    <Tabs defaultValue="PractitionerRole" className="min-w-0">
      <TabsList>
        <TabsTrigger value="PractitionerRole">PractitionerRole</TabsTrigger>
        <TabsTrigger value="Practitioner">Practitioner</TabsTrigger>
      </TabsList>
      <TabsContent value="PractitionerRole">
        <RoleTable
          {...pick}
          listed={listed}
          // With no list, a refused _include must not remove the table
          params={list ? ROLES_WITH_CLINICIAN : ALL}
        />
      </TabsContent>
      <TabsContent value="Practitioner">
        <PractitionerTable {...pick} listed={listed} />
      </TabsContent>
    </Tabs>
  );
}
