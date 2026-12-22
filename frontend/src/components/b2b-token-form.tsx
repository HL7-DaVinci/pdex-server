import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Braces } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { CodeView } from "@/components/code-view";
import { JsonEditorDialog } from "@/components/json-editor-dialog";
import { Row, Rule } from "@/components/labeled-row";
import { signInStatusKey, Value } from "@/components/sign-in-section";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  applyRequester,
  type B2bObject,
  type B2bTextMember,
  defaultB2bObject,
  hasUnshownMember,
  isB2bObject,
  isSelectObject,
  parsePurposes,
  payerOptions,
  type RequesterOption,
  readPurposes,
  readText,
  requesterOptions,
  selectedRequester,
  writePurposes,
  writeText,
} from "@/lib/b2b-token";
import {
  type B2bScenario,
  getPeople,
  getStoredB2bFields,
  type People,
  requestB2bToken,
  setStoredB2bFields,
  type UdapB2bStatus,
} from "@/lib/sign-in";

// The forms of the values, not values of any server
const TEXT_MEMBERS: { member: B2bTextMember; placeholder: string }[] = [
  { member: "version", placeholder: "1" },
  {
    member: "organization_id",
    placeholder: "urn:oid:2.16.840.1.113883.4.6#...",
  },
  { member: "organization_name", placeholder: "Name of the organization" },
  { member: "subject_id", placeholder: "urn:oid:2.16.840.1.113883.4.6#..." },
  { member: "subject_name", placeholder: "Name of the requester" },
  { member: "subject_role", placeholder: "http://snomed.info/sct#..." },
];

const PURPOSE_PLACEHOLDER = "urn:oid:2.16.840.1.113883.5.8#..., ...";

function RequesterSelect({
  id,
  scenario,
  options,
  selected,
  onSelect,
}: {
  id: string;
  scenario: B2bScenario;
  options: RequesterOption[];
  /** Undefined when the fields hold a value that no option gives. */
  selected: string | undefined;
  onSelect: (value: string) => void;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{scenario === "payer" ? "Payer" : "Requester"}</Label>
      <Select value={selected ?? ""} onValueChange={onSelect}>
        <SelectTrigger
          id={id}
          size="sm"
          className="h-auto w-full py-1.5 text-xs whitespace-normal data-[size=sm]:h-auto *:data-[slot=select-value]:line-clamp-none"
        >
          <SelectValue placeholder="Other value" />
        </SelectTrigger>
        <SelectContent>
          {options.map(({ value, organization, practitioner }) => (
            <SelectItem key={value} value={value}>
              <span className="flex min-w-0 flex-col items-start gap-0.5 text-left">
                <span>
                  {organization.name}{" "}
                  <span className="font-mono text-xs text-muted-foreground">
                    {`Organization/${organization.id}`}
                  </span>{" "}
                </span>
                {scenario === "provider" && (
                  <span>
                    {practitioner ? (
                      <>
                        {practitioner.name}{" "}
                        <span className="font-mono text-xs text-muted-foreground">
                          {`Practitioner/${practitioner.id}`}
                        </span>
                      </>
                    ) : (
                      <span className="text-muted-foreground">
                        No practitioner
                      </span>
                    )}
                  </span>
                )}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * The card of an offered B2B token. With `withPeople`, it starts from the
 * Organizations (and for a provider the Practitioners) of the server, and shows
 * the form only after that read ends, because the form takes its start values
 * once.
 */
export function B2bTokenForm({
  server,
  scenario,
  offer,
  withPeople,
}: {
  server: string;
  scenario: B2bScenario;
  offer: UdapB2bStatus;
  withPeople: boolean;
}) {
  const people = useQuery({
    queryKey: ["auth", "people"],
    queryFn: getPeople,
    enabled: withPeople,
  });
  if (withPeople && people.isPending) {
    return <p className="text-xs text-muted-foreground">Loading...</p>;
  }
  // A disabled query still returns the cache of another server
  const data = withPeople ? people.data : undefined;
  return (
    <>
      {withPeople && people.isError && !data && (
        <p className="text-xs text-destructive">
          The app could not read the people of this server.
        </p>
      )}
      <B2bTokenFields
        server={server}
        scenario={scenario}
        offer={offer}
        people={data}
      />
    </>
  );
}

/**
 * The `hl7-b2b` object is the source of truth: the fields and the selects read
 * and write it, and the JSON editor can make it wrong on purpose.
 */
function B2bTokenFields({
  server,
  scenario,
  offer,
  people,
}: {
  server: string;
  scenario: B2bScenario;
  offer: UdapB2bStatus;
  people: People | undefined;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const [stored] = useState(() => getStoredB2bFields(server, scenario));
  const [scope, setScope] = useState(stored.scope);
  const [sendObject, setSendObject] = useState(stored.sendObject);
  const options =
    scenario === "payer" ? payerOptions(people) : requesterOptions(people);
  const [body, setBody] = useState<B2bObject>(
    () => stored.hl7B2b ?? defaultB2bObject(options),
  );
  // Hidden only when the selects carry the start object. Else a collapsed card
  // would hide the fields that the tester needs.
  const [showObject, setShowObject] = useState(
    () => options.length === 0 || !isSelectObject(body, options),
  );
  const [purposeText, setPurposeText] = useState("");
  const [editing, setEditing] = useState(false);

  const purposes = readPurposes(body);
  // The typed text keeps its commas and spaces while it gives the same list
  const shownPurposes =
    parsePurposes(purposeText).join("\n") === purposes.join("\n")
      ? purposeText
      : purposes.join(", ");

  const request = useMutation({
    mutationFn: () => {
      setStoredB2bFields(server, scenario, {
        scope,
        sendObject,
        hl7B2b: body,
      });
      return requestB2bToken({
        server,
        scenario,
        scope,
        tokenEndpoint: offer.tokenEndpoint ?? "",
        registrationEndpoint: offer.registrationEndpoint ?? "",
        ...(sendObject && { hl7B2b: body }),
      });
    },
    // A new token starts a new page, so no Group or list of an earlier
    // organization stays in memory
    onSuccess: () => window.location.assign("/"),
    // The status can differ after a refusal, for example other endpoints after a 409
    onError: () =>
      queryClient.invalidateQueries({ queryKey: signInStatusKey(server) }),
  });
  const granted = request.data;

  return (
    <div className="space-y-3">
      <Value label="Token endpoint" value={offer.tokenEndpoint ?? ""} />
      <Value
        label="Registration endpoint"
        value={offer.registrationEndpoint ?? ""}
      />
      <Value label="Client URI" value={offer.clientUri ?? ""} />
      <div className="space-y-1">
        <Label htmlFor={`${id}-scope`}>Scopes</Label>
        <Input
          id={`${id}-scope`}
          value={scope}
          onChange={(event) => setScope(event.target.value)}
          className="h-8 text-xs"
        />
      </div>
      <div className="flex items-center gap-2">
        <Checkbox
          id={`${id}-send`}
          checked={sendObject}
          onCheckedChange={(checked) => setSendObject(checked === true)}
        />
        <Label htmlFor={`${id}-send`}>Send the hl7-b2b object</Label>
      </div>
      {sendObject ? (
        <>
          {options.length > 0 && (
            <RequesterSelect
              id={`${id}-requester`}
              scenario={scenario}
              options={options}
              selected={selectedRequester(body, options)?.value}
              onSelect={(value) => {
                const option = options.find((entry) => entry.value === value);
                if (option) setBody(applyRequester(body, option));
              }}
            />
          )}
          <div>
            <Button
              variant="outline"
              size="sm"
              aria-expanded={showObject}
              onClick={() => setShowObject(!showObject)}
            >
              {showObject ? "Hide" : "Show"} the hl7-b2b object
            </Button>
          </div>
          {showObject && (
            <>
              <div className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-3 text-sm">
                {TEXT_MEMBERS.map(({ member, placeholder }) => (
                  <Row key={member} label={member} htmlFor={`${id}-${member}`}>
                    <Input
                      id={`${id}-${member}`}
                      className="h-8 font-mono text-xs"
                      placeholder={placeholder}
                      value={readText(body, member)}
                      onChange={(event) =>
                        setBody(writeText(body, member, event.target.value))
                      }
                    />
                  </Row>
                ))}
                <Row label="purpose_of_use" htmlFor={`${id}-purpose`}>
                  <Input
                    id={`${id}-purpose`}
                    className="h-8 font-mono text-xs"
                    placeholder={PURPOSE_PLACEHOLDER}
                    value={shownPurposes}
                    onChange={(event) => {
                      setPurposeText(event.target.value);
                      setBody(
                        writePurposes(body, parsePurposes(event.target.value)),
                      );
                    }}
                  />
                  <Rule>Separate the values with a comma</Rule>
                </Row>
              </div>
              {hasUnshownMember(body) && (
                <Rule>
                  The object has a member that these fields cannot show. Use
                  Edit JSON.
                </Rule>
              )}
              <div className="space-y-2">
                <div className="flex items-center gap-3">
                  <h4 className="text-xs font-semibold">hl7-b2b</h4>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 px-2 text-xs"
                    onClick={() => setEditing(true)}
                  >
                    <Braces aria-hidden className="size-3" />
                    Edit JSON
                  </Button>
                </div>
                <CodeView
                  value={JSON.stringify(body, null, 2)}
                  language="json"
                  label="hl7-b2b object"
                />
              </div>
            </>
          )}
        </>
      ) : (
        <Rule>The token request has no extensions claim.</Rule>
      )}
      {request.error && (
        <p className="whitespace-pre-wrap text-xs text-destructive">
          {request.error.message}
        </p>
      )}
      {granted && (
        <>
          <Value label="Scopes granted" value={granted.scope} />
          {granted.expiresAt && (
            <Value
              label="Expires"
              value={new Date(granted.expiresAt).toLocaleString()}
            />
          )}
        </>
      )}
      <div>
        <Button
          size="sm"
          onClick={() => request.mutate()}
          disabled={request.isPending || request.isSuccess}
        >
          Request token
        </Button>
      </div>
      {editing && (
        <JsonEditorDialog
          data={body}
          title="hl7-b2b object"
          description="The value of the hl7-b2b member of the extensions claim"
          onClose={() => setEditing(false)}
          onSave={(data) => {
            if (!isB2bObject(data)) {
              toast.error("The JSON needs to be an object");
              return;
            }
            setBody(data);
            setEditing(false);
          }}
        />
      )}
    </div>
  );
}
