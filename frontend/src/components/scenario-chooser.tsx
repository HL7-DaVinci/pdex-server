import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { Patient } from "fhir/r4";
import { type ReactNode, useState } from "react";
import { QueryError } from "@/components/query-error";
import { SignInButton } from "@/components/sign-in-section";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useOpenScenario } from "@/hooks/use-open-scenario";
import { usePagedSearch } from "@/hooks/use-paged-search";
import { formatPatientName } from "@/lib/clinical-formatters";
import { getPeople, type SignInStatus } from "@/lib/sign-in";

export const PATIENT_SCOPE =
  "openid fhirUser launch/patient patient/*.rs patient/Consent.cu";

const SKIP_FORM_STORAGE_KEY = "fhir-sign-in-skip-form";

// The browser can refuse access to its storage. The checkbox then starts
// checked.
function readSkipForm(): boolean {
  try {
    return localStorage.getItem(SKIP_FORM_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

function writeSkipForm(skipForm: boolean) {
  try {
    localStorage.setItem(SKIP_FORM_STORAGE_KEY, String(skipForm));
  } catch {
    // The checkbox keeps its value only while the page is open
  }
}

interface PatientPickerProps {
  server: string;
  status: SignInStatus;
  /** Goes to `SignInButton` as the gate computes it. */
  udapScope?: string;
  /** The plain sign-in, shown when the people read fails. */
  children: ReactNode;
}

const reference = (patientId: string) => `Patient/${patientId}`;

/** `patients` is undefined while the list loads. */
function PatientSelect({
  patients,
  value,
  onChange,
}: {
  patients: { id: string; name: string }[] | undefined;
  value: string;
  onChange: (id: string) => void;
}) {
  if (patients?.length === 0) {
    return <p className="text-sm">This server has no Patient resources.</p>;
  }
  return (
    <div className="space-y-1">
      <Label htmlFor="sign-in-patient">Patient</Label>
      <Select value={value} onValueChange={onChange} disabled={!patients}>
        <SelectTrigger
          id="sign-in-patient"
          size="sm"
          className="w-full text-xs"
        >
          <SelectValue placeholder="Select a patient..." />
        </SelectTrigger>
        <SelectContent>
          {patients?.map((patient) => (
            <SelectItem key={patient.id} value={patient.id}>
              {patient.name}{" "}
              <span className="font-mono text-xs text-muted-foreground">
                {reference(patient.id)}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function ScenarioCard({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <h3 className="text-sm font-semibold leading-none">{title}</h3>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 px-4">{children}</CardContent>
    </Card>
  );
}

/**
 * Shows the PDex scenarios. `children` is the content of the Patient Access
 * card and `provider` the content of the Provider Access card. The other
 * scenarios do not sign in.
 */
export function ScenarioChooser({
  children,
  provider,
}: {
  children: ReactNode;
  provider: ReactNode;
}) {
  return (
    <>
      <p className="text-sm">Choose a scenario for this browser session.</p>
      <ScenarioCard
        title="Patient Access"
        description="A member signs in (authorization code) and reads the member record."
      >
        {children}
      </ScenarioCard>
      <ScenarioCard
        title="Provider Access"
        description="The app server gets a B2B token (client credentials with hl7-b2b) for a provider organization."
      >
        {provider}
      </ScenarioCard>
      <ScenarioCard
        title="Payer-to-Payer"
        description="A payer requests the record of a member from a previous payer."
      >
        <p className="text-sm">Not built.</p>
      </ScenarioCard>
    </>
  );
}

/**
 * Signs in as a patient that the tester selects from the people of the server
 * of this app. A failed read of the people shows `children` in place of the
 * select.
 */
export function PatientPicker({
  server,
  status,
  udapScope,
  children,
}: PatientPickerProps) {
  const people = useQuery({ queryKey: ["auth", "people"], queryFn: getPeople });
  const [id, setId] = useState("");
  const [skipForm, setSkipForm] = useState(readSkipForm);

  if (people.isError) {
    return (
      <>
        <p className="text-sm text-destructive">
          The app could not read the people of this server.
        </p>
        {children}
      </>
    );
  }

  return (
    <>
      <PatientSelect
        patients={people.data?.patients}
        value={id}
        onChange={setId}
      />
      <div className="flex items-center gap-2">
        <Checkbox
          id="sign-in-skip-form"
          checked={skipForm}
          onCheckedChange={(checked) => {
            setSkipForm(checked === true);
            writeSkipForm(checked === true);
          }}
        />
        <Label htmlFor="sign-in-skip-form">
          Skip the sign-in form of the authorization server
        </Label>
      </div>
      <SignInButton
        server={server}
        status={status}
        udapScope={udapScope}
        person={{ loginHint: reference(id), skipForm, scope: PATIENT_SCOPE }}
        disabled={!id}
      />
    </>
  );
}

/**
 * Starts the Patient Access scenario on a server that needs no sign-in, with a
 * member that the tester selects from the Patient resources of the server.
 */
export function OpenPatientPicker() {
  const { records, total, isLoading, isError, error } = usePagedSearch<Patient>(
    "Patient",
    {},
  );
  const { setOpenScenario } = useOpenScenario();
  const navigate = useNavigate();
  const [id, setId] = useState("");

  if (isError) {
    return <QueryError error={error} fallback="Failed to read the patients" />;
  }

  // shortcut: the select lists only the first page of the search, add paging
  // or a name search when a target has more patients than one page
  const patients = isLoading
    ? undefined
    : records.flatMap((patient) =>
        patient.id
          ? [{ id: patient.id, name: formatPatientName(patient.name) }]
          : [],
      );
  return (
    <>
      <PatientSelect patients={patients} value={id} onChange={setId} />
      {total !== undefined && total > records.length && (
        <p className="text-xs text-muted-foreground">
          This shows {records.length} of {total} Patient resources.
        </p>
      )}
      <Button
        size="sm"
        disabled={!id}
        onClick={() => {
          setOpenScenario({ scenario: "patient", memberId: id });
          void navigate({ to: "/patient" });
        }}
      >
        Start
      </Button>
    </>
  );
}

/** Starts the Provider Access scenario on a server that needs no sign-in. */
export function OpenProviderStart() {
  const { setOpenScenario } = useOpenScenario();
  const navigate = useNavigate();
  return (
    <Button
      size="sm"
      onClick={() => {
        setOpenScenario({ scenario: "provider" });
        void navigate({ to: "/provider" });
      }}
    >
      Start
    </Button>
  );
}
