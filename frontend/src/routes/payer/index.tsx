import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { Group, Organization } from "fhir/r4";
import { Braces } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { JsonEditorDialog } from "@/components/json-editor-dialog";
import { ListTable } from "@/components/payer/list-table";
import {
  PatientPickerTable,
  PickerDialog,
  ProviderPickerTables,
} from "@/components/payer/picker";
import { ProviderTable } from "@/components/payer/provider-table";
import { QueryError } from "@/components/query-error";
import { useSignInStatus } from "@/components/sign-in-section";
import { TablePagination } from "@/components/table-pagination";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useFhirServer } from "@/hooks/use-fhir-server";
import { usePagedSearch } from "@/hooks/use-paged-search";
import {
  NO_CACHE,
  npisOf,
  useCreateList,
  useFindList,
  useIsListBusy,
  useList,
  useListBusy,
  usePayers,
  useSaveList,
} from "@/hooks/use-treatment-lists";
import { isB2bObject, npiFromIdentifier } from "@/lib/b2b-token";
import { referenceText } from "@/lib/group-format";
import { reportRequestError } from "@/lib/query-client";
import {
  addProvider,
  listMember,
  TREATMENT_RELATIONSHIP_PROFILE,
} from "@/lib/treatment-relationship";

export const Route = createFileRoute("/payer/")({
  validateSearch: (search: Record<string, unknown>): { list?: string } =>
    typeof search.list === "string" ? { list: search.list } : {},
  component: PayerPage,
});

// A Select item cannot have an empty value, and no reference can be this one
const ALL_PAYERS = "*";
const SEARCH_OPTIONS = { headers: NO_CACHE };

const payerReference = (payer: Organization) => `Organization/${payer.id}`;

function PayerName({ payer }: { payer: Organization }) {
  return (
    <>
      {payer.name}{" "}
      <span className="font-mono text-xs break-all text-muted-foreground">
        {payerReference(payer)}
      </span>
    </>
  );
}

function PayerPage() {
  const { serverUrl } = useFhirServer();
  // A payer and a list belong to one server
  return <PayerContent key={serverUrl} />;
}

function PayerContent() {
  const { serverUrl } = useFhirServer();
  const { query: statusQuery } = useSignInStatus(serverUrl);
  const payers = usePayers();
  const [chosen, setChosen] = useState(ALL_PAYERS);

  if (payers.isLoading) {
    return <p className="p-6 text-xs text-muted-foreground">Loading...</p>;
  }

  const sent = statusQuery.data?.signedIn ? statusQuery.data.hl7B2b : undefined;
  const npi = npiFromIdentifier(
    isB2bObject(sent) ? sent.organization_id : undefined,
  );
  const options = payers.data ?? [];
  const ofToken = npi
    ? options.filter((payer) => npisOf(payer).includes(npi))
    : [];
  const tokenPayer = ofToken.length === 1 ? ofToken[0] : undefined;
  const payer = tokenPayer
    ? payerReference(tokenPayer)
    : chosen === ALL_PAYERS
      ? ""
      : chosen;

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        {tokenPayer ? (
          <p className="text-sm">
            <span className="text-muted-foreground">Payer: </span>
            <PayerName payer={tokenPayer} />
          </p>
        ) : (
          <PayerSelect options={options} value={chosen} onChange={setChosen} />
        )}
      </div>
      {statusQuery.data?.signedIn && !tokenPayer && payers.isSuccess && (
        <p className="text-sm">
          No single payer of this server has the NPI of the token. The server
          can hide lists from this token.
        </p>
      )}
      <QueryError error={payers.error} fallback="Failed to read the payers" />
      <Lists key={payer} payer={payer} />
    </div>
  );
}

function PayerSelect({
  options,
  value,
  onChange,
}: {
  options: Organization[];
  value: string;
  onChange: (value: string) => void;
}) {
  const navigate = useNavigate();
  return (
    <>
      <Label htmlFor="payer-select">Payer</Label>
      <Select
        value={value}
        onValueChange={(next) => {
          onChange(next);
          // The selected list can belong to another payer
          void navigate({ to: ".", search: () => ({}) });
        }}
      >
        <SelectTrigger id="payer-select" size="sm" className="max-w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL_PAYERS}>All payers</SelectItem>
          {options.map((option) => (
            <SelectItem key={option.id} value={payerReference(option)}>
              <PayerName payer={option} />
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}

/** `payer` is empty for all payers. */
function Lists({ payer }: { payer: string }) {
  const { list: selected } = Route.useSearch();
  const navigate = useNavigate();
  const params = useMemo(
    () => ({
      _profile: TREATMENT_RELATIONSHIP_PROFILE,
      "managing-entity": payer,
      // Else a saved list moves to the end of the table
      _sort: "_id",
    }),
    [payer],
  );
  const { records, total, isLoading, isError, error, pagination } =
    usePagedSearch<Group>("Group", params, SEARCH_OPTIONS);
  const busy = useListBusy();
  const create = useCreateList();
  const [patient, setPatient] = useState<string>();
  const [picking, setPicking] = useState(false);
  const [existing, setExisting] = useState<{ id: string; patient: string }>();

  const find = useFindList();
  const openList = (id: string) =>
    void navigate({ to: ".", search: () => ({ list: id }) });

  const close = () => {
    setPicking(false);
    setPatient(undefined);
    // A read that ends after this must not open a picker or a list
    find.reset();
  };
  const startCreate = () => {
    create.reset();
    setExisting(undefined);
    setPicking(true);
  };
  const pickPatient = (member: string) =>
    find.mutate(
      { payer, patient: member },
      {
        onSuccess: (id) => {
          if (id === null) return setPatient(member);
          close();
          setExisting({ id, patient: member });
          openList(id);
        },
      },
    );
  const createList = (member: string, provider: string) => {
    close();
    create.mutate(
      { payer, patient: member, provider },
      { onSuccess: openList },
    );
  };

  return (
    <>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold">
            Lists
            {!isLoading && total !== undefined && (
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                (<span className="tabular">{total}</span> found)
              </span>
            )}
          </h2>
          <div className="flex items-center gap-3">
            {!payer && (
              <span className="text-xs text-muted-foreground">
                Select a payer to create a list.
              </span>
            )}
            <Button size="sm" disabled={!payer || busy} onClick={startCreate}>
              Create list
            </Button>
          </div>
        </div>
        <QueryError error={create.error} fallback="Failed to create the list" />
        {isError ? (
          <QueryError error={error} fallback="Failed to search the lists" />
        ) : (
          <div>
            <ListTable
              lists={records}
              selected={selected}
              loading={isLoading}
              showPayer={!payer}
            />
            <TablePagination {...pagination} />
          </div>
        )}
      </section>

      {existing && existing.id === selected && (
        <p role="status" className="text-sm">
          {existing.patient} already has a list of this payer. No list was
          created.
        </p>
      )}
      {selected && <ListDetail key={selected} id={selected} />}

      {picking && !patient && (
        <PickerDialog
          title="Select a patient"
          description="The member of the new list"
          onClose={close}
        >
          <QueryError error={find.error} fallback="Failed to read the lists" />
          {find.isPending && (
            <p className="text-xs text-muted-foreground">Loading...</p>
          )}
          <PatientPickerTable onPick={pickPatient} disabled={find.isPending} />
        </PickerDialog>
      )}
      {picking && patient && (
        <PickerDialog
          title="Select the first provider"
          description={`The new list of ${patient}`}
          onClose={close}
        >
          <ProviderPickerTables
            action="Create list"
            onPick={(provider) => createList(patient, provider)}
          />
        </PickerDialog>
      )}
    </>
  );
}

function ListDetail({ id }: { id: string }) {
  const { data: group, error } = useList(id);
  const busy = useListBusy();
  const save = useSaveList();
  // Its own mutation, so that the page does not repeat the error of the editor
  const edit = useSaveList();
  const isBusy = useIsListBusy();
  const [adding, setAdding] = useState(false);
  // The list as it was when the editor opened, so a later read keeps the text
  const [editing, setEditing] = useState<Group>();

  if (!group) {
    return error ? (
      <QueryError error={error} fallback="Failed to read the list" />
    ) : (
      <p className="text-xs text-muted-foreground">Loading...</p>
    );
  }
  const member = listMember(group) ?? `Group/${group.id}`;
  const payer = referenceText(group.managingEntity);
  const onSave = (next: Group) => save.mutate({ read: group, next });

  return (
    <section className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold break-all">
          Providers of {member}
          {payer && ` for ${payer}`}
        </h3>
        <div className="flex items-center gap-2">
          <Button size="sm" disabled={busy} onClick={() => setAdding(true)}>
            Add provider
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => setEditing(group)}
          >
            <Braces aria-hidden className="size-3" />
            Edit JSON
          </Button>
        </div>
      </div>
      <QueryError error={save.error} fallback="Failed to save the list" />
      <QueryError error={error} fallback="Failed to read the list" />
      {group.active === false && (
        <p className="text-sm">
          The list is inactive (Group.active is false), so the match ignores it.
        </p>
      )}
      <ProviderTable group={group} busy={busy} onSave={onSave} />
      <p className="text-xs text-muted-foreground">
        A change affects new matches only. A Group that was matched before keeps
        its members.
      </p>
      {adding && (
        <PickerDialog
          title="Add provider"
          description={`A provider of ${member}`}
          onClose={() => setAdding(false)}
        >
          <ProviderPickerTables
            action="Add provider"
            list={group}
            onPick={(reference) => {
              setAdding(false);
              onSave(addProvider(group, reference));
            }}
          />
        </PickerDialog>
      )}
      {editing && (
        <JsonEditorDialog
          data={editing}
          title={`Group/${editing.id}`}
          description="The PUT sends the JSON as it is"
          successToast={false}
          saving={busy}
          onClose={() => setEditing(undefined)}
          onSave={(next) => {
            if (isBusy()) return;
            save.reset();
            // The editor keeps the text until the server takes it
            edit.mutate(
              { read: editing, next },
              {
                onSuccess: () => setEditing(undefined),
                // The dialog covers the text of the page
                onError: (failure) => {
                  // The common report skips a 401, and the gate can stay open
                  if (failure.status === 401) toast.error(failure.message);
                  else reportRequestError(failure);
                },
              },
            );
          }}
        />
      )}
    </section>
  );
}
