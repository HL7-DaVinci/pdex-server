import type { Coverage, Organization, Patient } from "fhir/r4";
import {
  type ComponentProps,
  type ReactNode,
  useId,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { ClinicalTable } from "@/components/clinical-table";
import { EditJsonButton } from "@/components/edit-json-button";
import { Field } from "@/components/field";
import { JsonEditorDialog } from "@/components/json-editor-dialog";
import { QueryError } from "@/components/query-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fhirFetch } from "@/hooks/use-fhir-api";
import { useFhirServer } from "@/hooks/use-fhir-server";
import { useMemberCoverages } from "@/hooks/use-member-api";
import { NAME_SORT, usePagedSearch } from "@/hooks/use-paged-search";
import { formatPatientName } from "@/lib/clinical-formatters";
import { referenceText } from "@/lib/group-format";
import { isRelativeReference, referenceParts } from "@/lib/member-record";
import {
  applyFields,
  blockFromServer,
  fieldsFromBlock,
  isMemberBlock,
  type MemberBlock,
  type MemberFields,
  missingElements,
} from "@/lib/provider-match";
import { cn } from "@/lib/utils";

type Attestation = Pick<
  MemberFields,
  "practitionerNpi" | "organizationNpi" | "attestedOn"
>;
type TextField = Exclude<keyof MemberFields, "payor">;

const GENDERS = ["male", "female", "other", "unknown"];
// A select item cannot have the empty string as its value
const NO_GENDER = "__none__";
const FULL_DATE = /^(\d{4}-\d{2}-\d{2})?$/;

function TextInput({
  value,
  onChange,
  type,
  ...field
}: Omit<ComponentProps<typeof Field>, "children"> & {
  value: string;
  onChange: (value: string) => void;
  type?: "date";
}) {
  return (
    <Field {...field}>
      {(control) => (
        <Input
          {...control}
          // A partial date from the JSON editor stays visible as text
          type={type === "date" && FULL_DATE.test(value) ? "date" : "text"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

function GenderField({
  value,
  onChange,
  warning,
}: {
  value: string;
  onChange: (value: string) => void;
  warning?: string;
}) {
  const options =
    value && !GENDERS.includes(value) ? [...GENDERS, value] : GENDERS;
  return (
    <Field label="Gender" warning={warning}>
      {(control) => (
        <Select
          value={value}
          onValueChange={(next) => onChange(next === NO_GENDER ? "" : next)}
        >
          <SelectTrigger {...control} className="w-full">
            <SelectValue placeholder="Not set" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_GENDER}>(none)</SelectItem>
            {options.map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  );
}

const FIELD_GRID =
  "grid gap-x-4 gap-y-4 grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]";

function FormSection({
  title,
  help,
  className,
  children,
}: {
  title: string;
  help: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={cn(
        "grid gap-x-8 gap-y-3 border-t py-6 md:grid-cols-[14rem_minmax(0,1fr)]",
        className,
      )}
    >
      <div>
        <h4 className="text-sm font-semibold">{title}</h4>
        <p className="mt-1 text-xs text-muted-foreground">{help}</p>
      </div>
      {children}
    </section>
  );
}

function FieldGroup({
  title,
  help,
  children,
}: {
  title: string;
  help: string;
  children: ReactNode;
}) {
  return (
    <FormSection title={title} help={help}>
      <div className={FIELD_GRID}>{children}</div>
    </FormSection>
  );
}

function PatientResults({
  params,
  onChoose,
}: {
  params: Record<string, string>;
  onChoose: (patient: Patient) => void;
}) {
  const { records, isLoading, error } = usePagedSearch<Patient>("Patient", {
    ...params,
    ...NAME_SORT,
  });
  if (error) return <QueryError error={error} />;
  if (isLoading) return null;
  if (records.length === 0) {
    return <p className="text-sm text-muted-foreground">No Patient found</p>;
  }
  return (
    <ul className="space-y-1">
      {records.map((patient) => (
        <li key={patient.id} className="flex items-center gap-2 text-sm">
          <span className="font-mono text-xs">{patient.id}</span>
          <span>{formatPatientName(patient.name)}</span>
          <span className="text-muted-foreground">{patient.birthDate}</span>
          <Button
            variant="outline"
            size="xs"
            aria-label={`Choose Patient/${patient.id}`}
            onClick={() => onChoose(patient)}
          >
            Choose
          </Button>
        </li>
      ))}
    </ul>
  );
}

function CoverageChoice({
  patient,
  onUse,
}: {
  patient: Patient;
  onUse: (coverage: Coverage) => void;
}) {
  const { data, isLoading, error } = useMemberCoverages(patient.id ?? "", {
    handledErrors: "all",
  });
  if (error) return <QueryError error={error} />;
  if (isLoading) return null;
  if (!data?.length) {
    return (
      <p className="text-sm text-muted-foreground">
        {`No Coverage for Patient/${patient.id}`}
      </p>
    );
  }
  return (
    <ul className="space-y-1">
      {data.map((coverage) => (
        <li key={coverage.id} className="flex items-center gap-2 text-sm">
          <span className="font-mono text-xs">{coverage.id}</span>
          <span>{coverage.subscriberId}</span>
          <span className="text-muted-foreground">
            {coverage.payor?.[0]?.reference ?? coverage.payor?.[0]?.display}
          </span>
          <Button
            variant="outline"
            size="xs"
            aria-label={`Use Coverage/${coverage.id}`}
            onClick={() => onUse(coverage)}
          >
            Use
          </Button>
        </li>
      ))}
    </ul>
  );
}

function BrowseResults({
  onUse,
}: {
  onUse: (patient: Patient, coverage: Coverage) => void;
}) {
  const { records, included, total, isLoading, error } =
    usePagedSearch<Coverage>("Coverage", { _include: "Coverage:beneficiary" });
  if (error) return <QueryError error={error} />;
  if (isLoading) return null;
  if (records.length === 0) {
    return <p className="text-sm text-muted-foreground">No Coverage found</p>;
  }
  const patients = new Map(
    included.flatMap((resource) =>
      resource.resourceType === "Patient" && resource.id
        ? [[resource.id, resource] as const]
        : [],
    ),
  );
  const patientOf = (coverage: Coverage) => {
    const parts = referenceParts(coverage.beneficiary?.reference);
    return parts?.type === "Patient" ? patients.get(parts.id) : undefined;
  };
  return (
    <div className="space-y-2">
      <ClinicalTable
        data={records}
        keyExtractor={(coverage, index) => coverage.id ?? index}
        columns={[
          {
            header: "Action",
            className: "whitespace-nowrap",
            accessor: (coverage) => {
              const patient = patientOf(coverage);
              return (
                patient && (
                  <Button
                    variant="outline"
                    size="xs"
                    aria-label={`Use Coverage/${coverage.id}`}
                    onClick={() => onUse(patient, coverage)}
                  >
                    Use
                  </Button>
                )
              );
            },
          },
          {
            header: "Patient id",
            accessor: (coverage) => {
              const patient = patientOf(coverage);
              return patient ? (
                <span className="font-mono text-xs">{patient.id}</span>
              ) : (
                <span className="text-muted-foreground">
                  {referenceText(coverage.beneficiary) ||
                    "No beneficiary reference"}
                </span>
              );
            },
            className: "whitespace-nowrap",
          },
          {
            header: "Name",
            accessor: (coverage) => {
              const patient = patientOf(coverage);
              return patient && formatPatientName(patient.name);
            },
          },
          {
            header: "Birth date",
            accessor: (coverage) => patientOf(coverage)?.birthDate,
            className: "whitespace-nowrap",
          },
          {
            header: "Coverage id",
            accessor: (coverage) => coverage.id,
            className: "whitespace-nowrap font-mono text-xs",
          },
          {
            header: "Subscriber id",
            accessor: (coverage) => coverage.subscriberId,
            className: "whitespace-nowrap",
          },
          {
            header: "Payor",
            accessor: (coverage) =>
              coverage.payor?.[0]?.reference ?? coverage.payor?.[0]?.display,
            className: "text-muted-foreground",
          },
        ]}
      />
      {total !== undefined && total > records.length && (
        <p className="text-xs text-muted-foreground">
          This shows {records.length} of {total} Coverage resources.
        </p>
      )}
    </div>
  );
}

/** Fills a block from a Patient and a Coverage of the selected server. */
function ServerPrefill({
  attestation,
  onFill,
}: {
  attestation: Attestation;
  onFill: (block: MemberBlock) => void;
}) {
  const { serverUrl } = useFhirServer();
  const [text, setText] = useState("");
  const [params, setParams] = useState<Record<string, string>>();
  const [patient, setPatient] = useState<Patient>();
  const [browsing, setBrowsing] = useState(false);
  const latestFill = useRef(0);

  const search = (name: "name" | "_id") => {
    latestFill.current++;
    setPatient(undefined);
    setBrowsing(false);
    setParams({ [name]: text.trim() });
  };

  const browse = () => {
    if (browsing) {
      setBrowsing(false);
      return;
    }
    latestFill.current++;
    setPatient(undefined);
    setParams(undefined);
    setBrowsing(true);
  };

  const fill = async (chosen: Patient, coverage: Coverage) => {
    const thisFill = ++latestFill.current;
    const reference = coverage.payor?.[0]?.reference;
    let organization: Organization | undefined;
    // Only a Type/id reference is read, so record data cannot send the browser to another host
    if (
      reference &&
      isRelativeReference(reference) &&
      referenceParts(reference)?.type === "Organization"
    ) {
      try {
        organization = await fhirFetch<Organization>(
          `${serverUrl}/${reference}`,
        );
      } catch {
        // The payor is then named by its stored reference
      }
    }
    if (thisFill !== latestFill.current) return;
    onFill(blockFromServer(chosen, coverage, attestation, organization));
  };

  return (
    <FormSection
      title="Fill from this server"
      help="Optional. Reads a Patient and a Coverage of this server into the fields below. Search for a Patient, or list all Coverages with their Patients."
      className="mt-5"
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Patient name or id">
            {(control) => (
              <Input
                {...control}
                className="w-64"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            )}
          </Field>
          <Button
            variant="outline"
            size="sm"
            disabled={!text.trim()}
            onClick={() => search("name")}
          >
            Search by name
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!text.trim()}
            onClick={() => search("_id")}
          >
            Search by id
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">
            Or pick from a list:
          </span>
          <Button
            variant="outline"
            size="sm"
            aria-expanded={browsing}
            onClick={browse}
          >
            List all Coverages
          </Button>
        </div>
        {params && (
          <PatientResults
            params={params}
            onChoose={(chosen) => {
              latestFill.current++;
              setPatient(chosen);
            }}
          />
        )}
        {patient && (
          <CoverageChoice
            patient={patient}
            onUse={(coverage) => void fill(patient, coverage)}
          />
        )}
        {browsing && (
          <BrowseResults
            onUse={(chosen, coverage) => void fill(chosen, coverage)}
          />
        )}
      </div>
    </FormSection>
  );
}

/** The fields of one member of the match request, and the same data as JSON. */
export function MemberBlockEditor({
  index,
  block,
  onChange,
  onRemove,
}: {
  /** The position of the block in the request, from 1. */
  index: number;
  block: MemberBlock;
  onChange: (block: MemberBlock) => void;
  onRemove?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  // The block keeps given names as a list, which drops a space at the end while it is typed
  const [givenDraft, setGivenDraft] = useState("");
  const fields = fieldsFromBlock(block);
  const setField = (changed: Partial<MemberFields>) =>
    onChange(applyFields(block, { ...fields, ...changed }));
  const shownGiven =
    givenDraft.split(/\s+/).filter(Boolean).join(" ") === fields.given
      ? givenDraft
      : fields.given;
  const payorIdentifier = fields.payor.identifier;

  const warnings = new Map(
    missingElements(block).map(({ path, message }) => [path, message]),
  );
  const nameWarning = (path: string) =>
    warnings.get("Patient.name") ?? warnings.get(path);
  const payorWarning = warnings.get("Coverage.payor");
  const payorWarningId = `${useId()}-payor-warning`;
  const text = (
    key: TextField,
    label: string,
    type?: "date",
    warning?: string,
  ) => (
    <TextInput
      label={label}
      type={type}
      warning={warning}
      value={key === "given" ? shownGiven : fields[key]}
      onChange={(value) => {
        if (key === "given") setGivenDraft(value);
        setField({ [key]: value });
      }}
    />
  );
  const setPayorIdentifier = (changed: { system?: string; value?: string }) =>
    setField({
      payor: {
        ...fields.payor,
        identifier: { ...payorIdentifier, ...changed },
      },
    });

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <h3>{`MemberBundle ${index}`}</h3>
        <EditJsonButton
          aria-label={`Edit JSON of member ${index}`}
          onClick={() => setEditing(true)}
        />
        {onRemove && (
          <Button
            variant="outline"
            size="xs"
            aria-label={`Remove member ${index}`}
            onClick={onRemove}
          >
            Remove
          </Button>
        )}
      </div>
      <ServerPrefill
        attestation={{
          practitionerNpi: fields.practitionerNpi,
          organizationNpi: fields.organizationNpi,
          attestedOn: fields.attestedOn,
        }}
        onFill={onChange}
      />
      <FieldGroup
        title="MemberPatient"
        help="The patient as the provider knows it."
      >
        {text(
          "family",
          "Family name",
          undefined,
          nameWarning("Patient.name.family"),
        )}
        {text(
          "given",
          "Given name",
          undefined,
          nameWarning("Patient.name.given"),
        )}
        {text(
          "birthDate",
          "Birth date",
          "date",
          warnings.get("Patient.birthDate"),
        )}
        <GenderField
          value={fields.gender}
          warning={warnings.get("Patient.gender")}
          onChange={(gender) => setField({ gender })}
        />
        {text("providerPatientId", "Provider patient ID")}
      </FieldGroup>
      <FieldGroup
        title="CoverageToMatch"
        help="The coverage that the payer matches on."
      >
        {text(
          "memberId",
          "Member ID",
          undefined,
          warnings.get("Coverage.subscriberId"),
        )}
        {/* One item that spans the grid, so the sentence stays under the payor fields and they start at the first column */}
        <div className="col-span-full space-y-1.5">
          <div className={FIELD_GRID}>
            <TextInput
              label="Payor identifier system"
              warningId={payorWarning ? payorWarningId : undefined}
              value={payorIdentifier?.system ?? ""}
              onChange={(system) => setPayorIdentifier({ system })}
            />
            <TextInput
              label="Payor identifier value"
              warningId={payorWarning ? payorWarningId : undefined}
              value={payorIdentifier?.value ?? ""}
              onChange={(value) => setPayorIdentifier({ value })}
            />
            <TextInput
              label="Payor display"
              warningId={payorWarning ? payorWarningId : undefined}
              value={fields.payor.display ?? ""}
              onChange={(display) =>
                setField({ payor: { ...fields.payor, display } })
              }
            />
          </div>
          {payorWarning && (
            <p id={payorWarningId} className="text-xs text-warning-text">
              {payorWarning}
            </p>
          )}
        </div>
      </FieldGroup>
      <FieldGroup
        title="Consent (treatment attestation)"
        help="Who attests the treatment relationship, and when."
      >
        {text(
          "practitionerNpi",
          "Practitioner NPI",
          undefined,
          warnings.get("Consent.performer"),
        )}
        {text("organizationNpi", "Organization NPI")}
        <TextInput
          label="Attested on"
          type="date"
          warning={warnings.get("Consent.dateTime")}
          value={fields.attestedOn}
          onChange={(attestedOn) => setField({ attestedOn })}
        />
      </FieldGroup>
      {editing && (
        <JsonEditorDialog
          data={block}
          title="Member block"
          description="Patient, Coverage and Consent of one MemberBundle"
          onClose={() => setEditing(false)}
          onSave={(data) => {
            if (!isMemberBlock(data)) {
              toast.error(
                "The JSON needs patient, coverage and consent objects",
              );
              return false;
            }
            onChange(data);
            setEditing(false);
          }}
        />
      )}
    </div>
  );
}
