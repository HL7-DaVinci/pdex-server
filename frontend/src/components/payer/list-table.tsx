import { Link } from "@tanstack/react-router";
import type { Group } from "fhir/r4";
import { ClinicalTable } from "@/components/clinical-table";
import { ReferenceName } from "@/components/member/record-source";
import { referenceText } from "@/lib/group-format";
import { listMember } from "@/lib/treatment-relationship";

export function ListTable({
  lists,
  selected,
  loading,
  showPayer,
}: {
  lists: Group[];
  selected: string | undefined;
  loading: boolean;
  showPayer: boolean;
}) {
  return (
    <ClinicalTable
      loading={loading}
      data={lists}
      keyExtractor={(group, index) => group.id ?? index}
      emptyMessage="No treatment relationship lists found."
      columns={[
        {
          header: "Member",
          accessor: (group) => {
            const member = listMember(group);
            return member ? (
              <ReferenceName reference={{ reference: member }} />
            ) : (
              <span className="text-muted-foreground">No member reference</span>
            );
          },
          className: "break-words",
        },
        ...(showPayer
          ? [
              {
                header: "Payer",
                accessor: ({ managingEntity }: Group) =>
                  managingEntity?.reference || managingEntity?.display ? (
                    <ReferenceName reference={managingEntity} />
                  ) : (
                    referenceText(managingEntity) || (
                      <span className="text-muted-foreground">No payer</span>
                    )
                  ),
                className: "break-words",
              },
            ]
          : []),
        {
          header: "Active providers",
          accessor: (group) => (
            <span className="tabular">
              {group.member?.filter((member) => !member.inactive).length ?? 0}
              {group.active === false && ", list inactive"}
            </span>
          ),
        },
        {
          header: "Group",
          accessor: (group) => (
            <Link
              to="/payer"
              search={{ list: group.id }}
              aria-current={group.id === selected ? "true" : undefined}
              className="font-mono text-xs break-all text-primary hover:underline aria-[current]:font-semibold aria-[current]:underline"
            >
              {group.id}
            </Link>
          ),
        },
      ]}
    />
  );
}
