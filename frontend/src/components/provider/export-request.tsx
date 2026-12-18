import type { Parameters } from "fhir/r4";
import { Braces, Calendar, Copy } from "lucide-react";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { ClinicalTable } from "@/components/clinical-table";
import { CodeView } from "@/components/code-view";
import { JsonEditorDialog } from "@/components/json-editor-dialog";
import { copy, KickOffAnswer } from "@/components/provider/request-review";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { FhirError } from "@/hooks/use-fhir-api";
import {
  dateToInstant,
  EXPORT_RESOURCE_TYPES,
  EXPORT_TYPES,
  hasParameter,
  hasUnshownParameter,
  instantToDate,
  isEditable,
  readExportFields,
  writeExportField,
} from "@/lib/data-export";

const INSTANT_PLACEHOLDER = "2026-12-01T00:00:00Z";

function Row({
  label,
  htmlFor,
  compact,
  children,
}: {
  label: string;
  /** The first control is a line of text height (radio, check box), not an input. */
  compact?: boolean;
  /** The control of the label. A row with no single control is a group with this name. */
  htmlFor?: string;
  children: React.ReactNode;
}) {
  const labelId = useId();
  const height = compact ? "h-4" : "h-9";
  if (htmlFor) {
    return (
      <>
        <Label htmlFor={htmlFor} className={`${height} font-mono text-xs`}>
          {label}
        </Label>
        <div className="min-w-0 space-y-1">{children}</div>
      </>
    );
  }
  return (
    <>
      <span
        id={labelId}
        className={`flex ${height} items-center font-mono text-xs leading-none font-medium`}
      >
        {label}
      </span>
      <fieldset aria-labelledby={labelId} className="min-w-0 space-y-1">
        {children}
      </fieldset>
    </>
  );
}

function Rule({
  children,
  spaced,
}: {
  children: React.ReactNode;
  spaced?: boolean;
}) {
  return (
    <p className={`${spaced ? "pt-2 " : ""}text-xs text-muted-foreground`}>
      {children}
    </p>
  );
}

function InstantField({
  id,
  name,
  value,
  disabled,
  onChange,
}: {
  id: string;
  name: "_since" | "_until";
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const date = instantToDate(value);
  return (
    <div className="relative max-w-md">
      <Input
        id={id}
        className="pr-9 font-mono"
        placeholder={INSTANT_PLACEHOLDER}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
      <button
        type="button"
        aria-label={`Pick ${name} date`}
        disabled={disabled}
        onClick={() => picker.current?.showPicker?.()}
        className="absolute top-px right-px bottom-px flex w-8 items-center justify-center rounded-r-md border-l border-input text-muted-foreground/60 transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-muted-foreground/60"
      >
        <Calendar aria-hidden className="size-3.5" />
      </button>
      <input
        ref={picker}
        type="date"
        max="9999-12-31"
        aria-label={`${name} date`}
        aria-hidden="true"
        tabIndex={-1}
        disabled={disabled}
        // A pick of the date already shown fires no change event, so only a midnight UTC value is shown.
        value={dateToInstant(date) === value ? date : ""}
        onChange={(event) => onChange(dateToInstant(event.target.value))}
        className="pointer-events-none absolute right-0 bottom-0 size-0 opacity-0"
      />
    </div>
  );
}

function toggled(list: string[], value: string, on: boolean): string[] {
  return on ? [...list, value] : list.filter((item) => item !== value);
}

export function ExportRequest({
  url,
  body,
  members,
  onChange,
  sending,
  error,
  onSend,
}: {
  url: string;
  body: Parameters;
  /** The Patient references of the members of the Group. */
  members: string[];
  onChange: (body: Parameters) => void;
  sending: boolean;
  error: FhirError | null;
  onSend: () => void;
}) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const fields = readExportFields(body);
  const locked = !isEditable(body);
  const json = JSON.stringify(body, null, 2);
  const write = <K extends keyof typeof fields>(
    field: K,
    value: (typeof fields)[K],
  ) => onChange(writeExportField(body, field, value));

  return (
    <div className="space-y-6">
      <p className="font-mono text-xs text-muted-foreground">{`POST ${url}`}</p>
      {locked && (
        <Rule>
          The fields cannot change this body: parameter is not an array. Use
          Edit JSON.
        </Rule>
      )}
      <div className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-4 text-sm">
        <Row label="exportType" compact>
          <RadioGroup
            aria-label="exportType"
            disabled={locked}
            value={
              EXPORT_TYPES.some(({ value }) => value === fields.exportType)
                ? fields.exportType
                : ""
            }
            onValueChange={(value) => write("exportType", value)}
          >
            {EXPORT_TYPES.map(({ value, hint }) => {
              const name = value.slice(value.indexOf("#") + 1);
              return (
                <div key={value} className="flex items-center gap-2">
                  <RadioGroupItem value={value} id={`${id}-${name}`} />
                  <Label
                    htmlFor={`${id}-${name}`}
                    className="font-mono text-xs"
                  >
                    {name}
                  </Label>
                  <span className="text-xs text-muted-foreground">{hint}</span>
                </div>
              );
            })}
          </RadioGroup>
        </Row>
        <Row label="_since" htmlFor={`${id}-since`}>
          <InstantField
            id={`${id}-since`}
            name="_since"
            value={fields.since}
            disabled={locked}
            onChange={(value) => write("since", value)}
          />
          {hasUnshownParameter(body, "since") && (
            <Rule>
              The body has a _since parameter that this field cannot show
            </Rule>
          )}
          <Rule>provider-delta needs _since</Rule>
        </Row>
        <Row label="_until" htmlFor={`${id}-until`}>
          <InstantField
            id={`${id}-until`}
            name="_until"
            value={fields.until}
            disabled={locked}
            onChange={(value) => write("until", value)}
          />
          {hasUnshownParameter(body, "until") && (
            <Rule>
              The body has a _until parameter that this field cannot show
            </Rule>
          )}
        </Row>
        <Row label="patient">
          <div className="max-w-md">
            <ClinicalTable
              data={members}
              keyExtractor={(reference) => reference}
              emptyMessage="No Patient member in this Group"
              columns={[
                {
                  header: "Select",
                  className: "w-px",
                  accessor: (reference) => (
                    <Checkbox
                      aria-label={`Select ${reference}`}
                      disabled={locked}
                      checked={fields.patients.includes(reference)}
                      onCheckedChange={(on) =>
                        write(
                          "patients",
                          toggled(fields.patients, reference, on === true),
                        )
                      }
                    />
                  ),
                },
                {
                  header: "Reference",
                  accessor: (reference) => reference,
                  className: "font-mono text-xs",
                },
              ]}
            />
          </div>
          {!hasParameter(body, "patients") && (
            <Rule>None selected: all members</Rule>
          )}
          {(hasUnshownParameter(body, "patients") ||
            fields.patients.some(
              (reference) => !members.includes(reference),
            )) && (
            <Rule>
              The body has a patient parameter that this table cannot show
            </Rule>
          )}
        </Row>
        <Row label="_type" compact>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-x-4 gap-y-2">
            {EXPORT_RESOURCE_TYPES.map((type) => (
              <div key={type} className="flex items-center gap-2">
                <Checkbox
                  id={`${id}-type-${type}`}
                  disabled={locked}
                  checked={fields.types.includes(type)}
                  onCheckedChange={(on) =>
                    write("types", toggled(fields.types, type, on === true))
                  }
                />
                <Label htmlFor={`${id}-type-${type}`} className="text-xs">
                  {type}
                </Label>
              </div>
            ))}
          </div>
          {!hasParameter(body, "types") && (
            <Rule>None selected: all types</Rule>
          )}
          {(hasUnshownParameter(body, "types") ||
            fields.types.some(
              (type) => !EXPORT_RESOURCE_TYPES.includes(type),
            )) && (
            <Rule>
              The body has a _type parameter that these check boxes cannot show
            </Rule>
          )}
        </Row>
        <Row label="_typeFilter" htmlFor={`${id}-typeFilter`}>
          <Input
            id={`${id}-typeFilter`}
            className="font-mono"
            value={fields.typeFilter}
            disabled={locked}
            onChange={(event) => write("typeFilter", event.target.value)}
          />
          <Rule>Each value is a FHIR search query</Rule>
        </Row>
      </div>
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <h3 className="text-sm font-semibold">Request body: Parameters</h3>
          <Button
            variant="outline"
            size="sm"
            className="h-6 px-2 text-xs"
            onClick={() => setEditing(true)}
          >
            <Braces aria-hidden className="size-3" />
            Edit JSON
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-6 px-2 text-xs"
            onClick={() => void copy(json)}
          >
            <Copy aria-hidden className="size-3" />
            Copy
          </Button>
        </div>
        <CodeView value={json} language="json" label="Request body" />
      </div>
      <div>
        <Button size="sm" disabled={sending} onClick={onSend}>
          Send
        </Button>
      </div>
      {error && <KickOffAnswer error={error} />}
      {editing && (
        <JsonEditorDialog
          data={body}
          title="Request body"
          description="Parameters of the $davinci-data-export request"
          onClose={() => setEditing(false)}
          onSave={(data) => {
            if (
              typeof data !== "object" ||
              data === null ||
              Array.isArray(data)
            ) {
              toast.error("The JSON needs to be an object");
              return;
            }
            onChange(data as Parameters);
            setEditing(false);
          }}
        />
      )}
    </div>
  );
}
