import type { Group } from "fhir/r4";
import { ClinicalTable } from "@/components/clinical-table";
import { NameAndReference } from "@/components/name-and-reference";
import { Button } from "@/components/ui/button";
import { useProvider } from "@/hooks/use-treatment-lists";
import { type GroupMember, referenceText } from "@/lib/group-format";
import { removeProvider, setInactive } from "@/lib/treatment-relationship";

function ProviderCell({ member }: { member: GroupMember }) {
  const { name, organization } = useProvider(member.entity);
  return (
    <div className="space-y-0.5 break-words">
      <div>
        <NameAndReference
          name={name}
          reference={referenceText(member.entity) || "No reference"}
        />
      </div>
      {organization && (
        <div className="text-muted-foreground">for {organization.name}</div>
      )}
    </div>
  );
}

function NpiCell({ member }: { member: GroupMember }) {
  const { npi, organization } = useProvider(member.entity);
  return (
    <div className="space-y-0.5 font-mono text-xs">
      <div>{npi}</div>
      {organization && <div>{organization.npi}</div>}
    </div>
  );
}

function RowActions({
  group,
  member,
  index,
  busy,
  onSave,
}: {
  group: Group;
  member: GroupMember;
  index: number;
  busy: boolean;
  onSave: (next: Group) => void;
}) {
  const { name } = useProvider(member.entity);
  const reference = referenceText(member.entity);
  const provider = name
    ? `${name} (${reference})`
    : reference || `member ${index + 1}`;
  const toggle = member.inactive ? "Activate" : "Deactivate";
  return (
    <div className="flex justify-end gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        aria-label={`${toggle} ${provider}`}
        onClick={() => onSave(setInactive(group, index, !member.inactive))}
      >
        {toggle}
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        aria-label={`Remove ${provider}`}
        onClick={() => onSave(removeProvider(group, index))}
      >
        Remove
      </Button>
    </div>
  );
}

export function ProviderTable({
  group,
  busy,
  onSave,
}: {
  group: Group;
  busy: boolean;
  onSave: (next: Group) => void;
}) {
  // A member has no id, so the place in the list is its key
  const rows = (group.member ?? []).map((member, index) => ({
    member,
    index,
  }));
  return (
    <ClinicalTable
      data={rows}
      keyExtractor={({ member, index }) =>
        `${index}/${member.entity?.reference}`
      }
      emptyMessage="No provider."
      columns={[
        {
          header: "Provider",
          accessor: ({ member }) => <ProviderCell member={member} />,
        },
        {
          header: "NPI",
          accessor: ({ member }) => <NpiCell member={member} />,
        },
        {
          header: "Status",
          accessor: ({ member }) => (member.inactive ? "inactive" : "active"),
        },
        {
          header: "Actions",
          hideHeader: true,
          accessor: ({ member, index }) => (
            <RowActions
              group={group}
              member={member}
              index={index}
              busy={busy}
              onSave={onSave}
            />
          ),
        },
      ]}
    />
  );
}
