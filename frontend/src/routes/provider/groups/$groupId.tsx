import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useParams } from "@tanstack/react-router";
import type { Group } from "fhir/r4";
import type { ReactNode } from "react";
import { ClinicalTable } from "@/components/clinical-table";
import { JsonButton } from "@/components/member/fhir-details";
import { QueryError } from "@/components/query-error";
import { ValueLines } from "@/components/value-lines";
import { type FhirError, fhirFetch } from "@/hooks/use-fhir-api";
import { useFhirServer } from "@/hooks/use-fhir-server";
import {
  characteristicValue,
  codesText,
  memberExtensions,
  referenceText,
  tokenText,
} from "@/lib/group-format";

export const Route = createFileRoute("/provider/groups/$groupId")({
  component: GroupPage,
});

function GroupPage() {
  const { groupId } = useParams({ from: "/provider/groups/$groupId" });
  const { serverUrl } = useFhirServer();
  const { data: group, error } = useQuery<Group, FhirError>({
    queryKey: ["fhir", "Group", groupId, serverUrl],
    queryFn: () =>
      fhirFetch<Group>(`${serverUrl}/Group/${encodeURIComponent(groupId)}`),
    // The page shows the error
    meta: { handledErrors: "all" },
    enabled: !!serverUrl && !!groupId,
  });

  if (error) {
    return (
      <div className="p-6">
        <QueryError error={error} fallback="Failed to read the Group" />
      </div>
    );
  }
  if (!group) return null;

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-3">
        <h2 className="font-mono text-base font-semibold">{`Group/${group.id}`}</h2>
        <JsonButton resource={group} />
      </div>

      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
        <Field label="meta.profile">
          <ValueLines values={group.meta?.profile ?? []} />
        </Field>
        <Field label="code">
          <ValueLines values={codesText(group.code)} />
        </Field>
        <Field label="identifier">
          <ValueLines values={(group.identifier ?? []).map(tokenText)} />
        </Field>
        <Field label="managingEntity">
          <ValueLines
            values={
              group.managingEntity ? [referenceText(group.managingEntity)] : []
            }
          />
        </Field>
      </dl>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Characteristics</h3>
        <ClinicalTable
          data={group.characteristic ?? []}
          keyExtractor={(_characteristic, index) => index}
          emptyMessage="No characteristic."
          columns={[
            {
              header: "Code",
              accessor: (characteristic) => (
                <ValueLines values={codesText(characteristic.code)} />
              ),
            },
            {
              header: "Value",
              accessor: (characteristic) => characteristicValue(characteristic),
              className: "font-mono text-xs break-all",
            },
            {
              header: "Exclude",
              accessor: (characteristic) =>
                characteristic.exclude === undefined
                  ? ""
                  : String(characteristic.exclude),
              className: "font-mono text-xs",
            },
            {
              header: "Period",
              accessor: (characteristic) =>
                [characteristic.period?.start, characteristic.period?.end]
                  .filter(Boolean)
                  .join(" to "),
              className: "font-mono text-xs",
            },
          ]}
        />
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">
          Members{" "}
          <span className="tabular font-normal text-muted-foreground">
            ({group.member?.length ?? 0})
          </span>
        </h3>
        <ClinicalTable
          data={group.member ?? []}
          keyExtractor={(_member, index) => index}
          emptyMessage="No member."
          columns={[
            {
              header: "Entity",
              accessor: (member) => member.entity.reference,
              className: "font-mono text-xs",
            },
            {
              header: "Inactive",
              accessor: (member) =>
                member.inactive === undefined ? "" : String(member.inactive),
              className: "font-mono text-xs",
            },
            {
              header: "Extensions",
              accessor: (member) => (
                <ValueLines values={memberExtensions(member)} />
              ),
            },
          ]}
        />
      </section>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="font-mono text-xs text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </>
  );
}
