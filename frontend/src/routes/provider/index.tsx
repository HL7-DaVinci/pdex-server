import { useMutation } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useReducer, useRef, useState } from "react";
import { JobResults } from "@/components/async-job/job-results";
import { MatchResult } from "@/components/provider/match-result";
import { MemberBlockEditor } from "@/components/provider/member-block";
import { MemberList } from "@/components/provider/member-list";
import { RequestReview } from "@/components/provider/request-review";
import { StepBar } from "@/components/step-bar";
import { Button } from "@/components/ui/button";
import { useFhirServer } from "@/hooks/use-fhir-server";
import {
  type MatchRequester,
  useMatchRequester,
} from "@/hooks/use-match-requester";
import { listJobs, newestFirst, saveJob, startAsyncJob } from "@/lib/async-job";
import { clearDraft, loadDraft, saveDraft } from "@/lib/match-draft";
import {
  buildMatchRequest,
  buildMemberBlock,
  fieldsFromBlock,
  type MemberBlock,
  type MemberFields,
  requestSummary,
} from "@/lib/provider-match";

type Step = "members" | "send" | "results";
const STEPS: Step[] = ["members", "send", "results"];

export const Route = createFileRoute("/provider/")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { step?: Step; job?: string } => ({
    ...(STEPS.includes(search.step as Step)
      ? { step: search.step as Step }
      : {}),
    ...(typeof search.job === "string" ? { job: search.job } : {}),
  }),
  component: MatchPage,
});

type Attestation = Pick<
  MemberFields,
  "practitionerNpi" | "organizationNpi" | "attestedOn"
>;

function newBlock(attestation: Attestation): MemberBlock {
  return buildMemberBlock({
    family: "",
    given: "",
    birthDate: "",
    gender: "",
    providerPatientId: "",
    memberId: "",
    payor: {},
    ...attestation,
  });
}

function ownAttestation({
  practitionerNpi,
  organizationNpi,
}: MatchRequester): Attestation {
  return {
    practitionerNpi,
    organizationNpi,
    attestedOn: new Date().toISOString().slice(0, 10),
  };
}

function MatchPage() {
  const { serverUrl } = useFhirServer();
  // The form takes its start values once, so it mounts after they are settled
  const requester = useMatchRequester(serverUrl);
  if (requester.loading) {
    return <p className="p-6 text-xs text-muted-foreground">Loading...</p>;
  }
  // The draft and the jobs belong to one server and one requester
  return (
    <MatchContent key={serverUrl} serverUrl={serverUrl} requester={requester} />
  );
}

function MatchContent({
  serverUrl,
  requester,
}: {
  serverUrl: string;
  requester: MatchRequester;
}) {
  const { step = "members", job: jobId } = Route.useSearch();
  const navigate = useNavigate();
  const nextKey = useRef(0);
  const [members, setMembers] = useState(() =>
    (
      loadDraft(serverUrl, requester.key) ?? [
        newBlock(ownAttestation(requester)),
      ]
    ).map((block) => ({ key: nextKey.current++, block })),
  );
  // The server fill calls onChange after an await, so changes must start from the latest list
  const membersRef = useRef(members);
  const [selectedKey, setSelectedKey] = useState(members[0].key);
  const [, refreshJobs] = useReducer((count: number) => count + 1, 0);
  const jobs = newestFirst(listJobs(serverUrl, requester.key));
  const selected = members.find(({ key }) => key === selectedKey) ?? members[0];
  const selectedIndex = members.indexOf(selected);
  const memberKey = selected.key;

  const goTo = (next: Step, job?: string) =>
    void navigate({
      to: ".",
      search: (previous) => ({ ...previous, step: next, ...(job && { job }) }),
    });

  const updateMembers = (
    change: (current: typeof members) => typeof members,
  ) => {
    const next = change(membersRef.current);
    membersRef.current = next;
    setMembers(next);
    saveDraft(
      serverUrl,
      requester.key,
      next.map(({ block }) => block),
    );
    return next;
  };

  const blocks = members.map(({ block }) => block);
  const request = buildMatchRequest(blocks);
  const send = useMutation({
    mutationFn: ({ body }: { body: typeof request; summary: string }) =>
      startAsyncJob(
        `${serverUrl}/Group/$provider-member-match`,
        body,
        "provider-member-match",
      ),
    meta: { handledErrors: "all" },
    onSuccess: (job, { summary }) => {
      saveJob(serverUrl, requester.key, { ...job, summary });
      refreshJobs();
      goTo("results", job.id);
    },
  });

  const addMember = () => {
    const current = membersRef.current;
    const last = fieldsFromBlock(current[current.length - 1].block);
    const key = nextKey.current++;
    updateMembers((list) => [
      ...list,
      {
        key,
        block: newBlock({
          practitionerNpi: last.practitionerNpi,
          organizationNpi: last.organizationNpi,
          attestedOn: last.attestedOn,
        }),
      },
    ]);
    setSelectedKey(key);
  };

  const removeSelected = () => {
    const removedKey = selected.key;
    const next = updateMembers((list) =>
      list.filter(({ key }) => key !== removedKey),
    );
    setSelectedKey(next[Math.min(selectedIndex, next.length - 1)].key);
  };

  const clearRequest = () => {
    clearDraft(serverUrl);
    const fresh = {
      key: nextKey.current++,
      block: newBlock(ownAttestation(requester)),
    };
    membersRef.current = [fresh];
    setMembers([fresh]);
    setSelectedKey(fresh.key);
  };

  return (
    <div className="p-6 space-y-6">
      <div>
        <h2 className="text-base font-semibold">Match</h2>
        <p className="mt-0.5 font-mono text-xs text-muted-foreground">{`POST ${serverUrl}/Group/$provider-member-match`}</p>
      </div>
      <StepBar
        steps={[
          { id: "members", label: `Members (${members.length})` },
          { id: "send", label: "Review and send" },
          { id: "results", label: `Results (${jobs.length})` },
        ]}
        current={step}
        onSelect={(id) => goTo(id as Step)}
      />
      {step === "members" && (
        <div className="grid gap-8 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <MemberList
            members={members}
            selectedKey={selected.key}
            onSelect={setSelectedKey}
            onAdd={addMember}
            onClear={clearRequest}
          />
          <div className="min-w-0 lg:border-l lg:pl-8">
            <MemberBlockEditor
              key={selected.key}
              index={selectedIndex + 1}
              block={selected.block}
              onChange={(changed) =>
                updateMembers((list) =>
                  list.map((entry) =>
                    entry.key === memberKey
                      ? { key: memberKey, block: changed }
                      : entry,
                  ),
                )
              }
              onRemove={members.length > 1 ? removeSelected : undefined}
            />
            <div className="border-t pt-5">
              <Button size="sm" onClick={() => goTo("send")}>
                Next: Review and send
              </Button>
            </div>
          </div>
        </div>
      )}
      {step === "send" && (
        <RequestReview
          blocks={blocks}
          request={request}
          sending={send.isPending}
          error={send.error}
          onBack={() => goTo("members")}
          onSend={() =>
            send.mutate({ body: request, summary: requestSummary(blocks) })
          }
        />
      )}
      {step === "results" && (
        <JobResults jobs={jobs} jobId={jobId} onRemoved={refreshJobs}>
          {({ manifest }, job) =>
            manifest &&
            job.kind === "provider-member-match" && (
              <MatchResult manifest={manifest} />
            )
          }
        </JobResults>
      )}
    </div>
  );
}
