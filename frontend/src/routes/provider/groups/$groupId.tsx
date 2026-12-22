import { useMutation, useQuery } from "@tanstack/react-query";
import {
  createFileRoute,
  useNavigate,
  useParams,
} from "@tanstack/react-router";
import type { Group } from "fhir/r4";
import { type ReactNode, useReducer, useState } from "react";
import { JobResults } from "@/components/async-job/job-results";
import { ClinicalTable } from "@/components/clinical-table";
import { JsonButton } from "@/components/member/fhir-details";
import { ExportRequest } from "@/components/provider/export-request";
import { QueryError } from "@/components/query-error";
import { StepBar } from "@/components/step-bar";
import { ValueLines } from "@/components/value-lines";
import { type FhirError, fhirFetch } from "@/hooks/use-fhir-api";
import { useFhirServer } from "@/hooks/use-fhir-server";
import { useMatchRequester } from "@/hooks/use-match-requester";
import { listJobs, newestFirst, saveJob, startAsyncJob } from "@/lib/async-job";
import {
  emptyExportBody,
  exportSummary,
  patientMembers,
} from "@/lib/data-export";
import {
  characteristicValue,
  codesText,
  memberExtensions,
  referenceText,
  tokenText,
} from "@/lib/group-format";

type Step = "group" | "export" | "results";
const STEPS: Step[] = ["group", "export", "results"];

export const Route = createFileRoute("/provider/groups/$groupId")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { step?: Step; job?: string } => ({
    ...(STEPS.includes(search.step as Step)
      ? { step: search.step as Step }
      : {}),
    ...(typeof search.job === "string" ? { job: search.job } : {}),
  }),
  component: GroupPage,
});

function GroupPage() {
  const { groupId } = useParams({ from: "/provider/groups/$groupId" });
  const { serverUrl } = useFhirServer();
  // The job list must not be read before the requester is settled
  const requester = useMatchRequester(serverUrl);
  if (requester.keyLoading) {
    return <p className="p-6 text-xs text-muted-foreground">Loading...</p>;
  }
  // The request body belongs to one server and one Group, and the jobs also to one requester
  return (
    <GroupContent
      key={`${serverUrl}/${groupId}`}
      groupId={groupId}
      serverUrl={serverUrl}
      requester={requester.key}
    />
  );
}

function GroupContent({
  groupId,
  serverUrl,
  requester,
}: {
  groupId: string;
  serverUrl: string;
  requester: string;
}) {
  const { step = "group", job: jobId } = Route.useSearch();
  const navigate = useNavigate();
  const [body, setBody] = useState(emptyExportBody);
  const [, refreshJobs] = useReducer((count: number) => count + 1, 0);
  const exportUrl = `${serverUrl}/Group/${encodeURIComponent(groupId)}/$davinci-data-export`;
  const jobs = newestFirst(listJobs(serverUrl, requester)).filter(
    (job) => job.kind === "davinci-data-export" && job.requestUrl === exportUrl,
  );
  const goTo = (next: Step, job?: string) =>
    void navigate({
      to: ".",
      search: (previous) => ({ ...previous, step: next, ...(job && { job }) }),
    });
  const send = useMutation({
    mutationFn: (request: typeof body) =>
      startAsyncJob(exportUrl, request, "davinci-data-export"),
    meta: { handledErrors: "all" },
    onSuccess: (job, request) => {
      saveJob(serverUrl, requester, {
        ...job,
        summary: exportSummary(request),
      });
      refreshJobs();
      goTo("results", job.id);
    },
  });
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

      <StepBar
        steps={[
          { id: "group", label: "Group" },
          { id: "export", label: "Export" },
          { id: "results", label: `Results (${jobs.length})` },
        ]}
        current={step}
        onSelect={(id) => goTo(id as Step)}
      />
      {step === "group" && (
        <>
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
                  group.managingEntity
                    ? [referenceText(group.managingEntity)]
                    : []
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
                  accessor: (characteristic) =>
                    characteristicValue(characteristic),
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
                    member.inactive === undefined
                      ? ""
                      : String(member.inactive),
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
        </>
      )}
      {step === "export" && (
        <ExportRequest
          url={exportUrl}
          body={body}
          members={patientMembers(group)}
          onChange={setBody}
          sending={send.isPending}
          error={send.error}
          onSend={() => send.mutate(body)}
        />
      )}
      {step === "results" && (
        <JobResults jobs={jobs} jobId={jobId} onRemoved={refreshJobs} />
      )}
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
