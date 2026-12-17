import { Link } from "@tanstack/react-router";
import type { FhirResource, Group, Patient } from "fhir/r4";
import { useNdjsonFile } from "@/components/async-job/ndjson-file";
import { ClinicalTable } from "@/components/clinical-table";
import { JsonButton } from "@/components/member/fhir-details";
import { QueryError } from "@/components/query-error";
import type { Manifest } from "@/lib/async-job";
import { formatPatientName } from "@/lib/clinical-formatters";
import { type GroupBucket, groupBucket } from "@/lib/provider-match";

const PARAMETER_BUCKETS = new Map<string, GroupBucket>([
  ["MatchedMembers", "matched"],
  ["NonMatchedMembers", "non-matched"],
  ["ConsentConstrainedMembers", "consent-constrained"],
]);

const MATCH_PARAMETERS_URL =
  "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/base-ext-match-parameters";

interface GroupCardData {
  /** The parameter name, for a Group of a Parameters file. */
  label?: string;
  group: Group;
}

function cardsOf(resource: unknown): GroupCardData[] {
  const value = resource as FhirResource;
  if (value.resourceType === "Group") return [{ group: value }];
  if (value.resourceType === "Parameters") {
    return (value.parameter ?? []).flatMap((parameter) =>
      parameter.resource?.resourceType === "Group"
        ? [{ label: parameter.name, group: parameter.resource as Group }]
        : [],
    );
  }
  return [];
}

function bucketOf({ label, group }: GroupCardData): GroupBucket {
  // In a Parameters file the parameter name gives the bucket
  return label === undefined
    ? groupBucket(group)
    : (PARAMETER_BUCKETS.get(label) ?? "unknown");
}

function GroupsTable({ cards }: { cards: GroupCardData[] }) {
  return (
    <ClinicalTable
      data={cards}
      keyExtractor={(_, index) => index}
      columns={[
        {
          header: "Bucket",
          accessor: (card) => {
            const bucket = bucketOf(card);
            const memberCount = card.group.member?.length ?? 0;
            return (
              <>
                <span className="font-medium">
                  {card.label ?? (bucket === "unknown" ? "Other" : bucket)}
                </span>
                {bucket === "matched" && memberCount === 0 && (
                  <p className="text-xs text-destructive">
                    Group.member is 1..* in the profile
                  </p>
                )}
              </>
            );
          },
        },
        {
          header: "Group id",
          accessor: (card) => card.group.id ?? "-",
          className: "font-mono text-xs",
        },
        {
          header: "Members",
          accessor: (card) => (
            <span className="tabular">{card.group.member?.length ?? 0}</span>
          ),
        },
        {
          header: "Profile",
          accessor: (card) =>
            (card.group.meta?.profile ?? []).map((profile) => (
              <p key={profile} className="font-mono text-xs break-all">
                {profile}
              </p>
            )),
        },
        {
          header: "Code",
          accessor: (card) =>
            (card.group.code?.coding ?? []).map((coding, index) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: codings of a read Group never reorder, and two can be equal
                key={`${coding.system}|${coding.code}|${index}`}
                className="mr-2 font-mono text-xs"
              >
                {coding.code}
              </span>
            )),
        },
        {
          header: "Actions",
          hideHeader: true,
          accessor: (card) => (
            <span className="flex items-center gap-3">
              <JsonButton resource={card.group} />
              {card.group.id && (
                <Link
                  to="/provider/groups/$groupId"
                  params={{ groupId: card.group.id }}
                  className="text-primary hover:underline"
                >
                  Open Group
                </Link>
              )}
            </span>
          ),
        },
      ]}
    />
  );
}

interface OutcomeRow {
  submitted: string;
  outcome: GroupBucket;
  reference: string;
  groupId: string;
}

function outcomeRows(cards: GroupCardData[]): OutcomeRow[] {
  return cards.flatMap((card) => {
    const outcome = bucketOf(card);
    return (card.group.member ?? []).map(({ entity }) => {
      const reference = entity.reference ?? entity.display ?? "-";
      const containedPatient = (ref: string | undefined) =>
        (card.group.contained ?? []).find(
          (resource): resource is Patient =>
            resource.resourceType === "Patient" &&
            ref !== undefined &&
            ref === `#${resource.id}`,
        );
      const extensionRef = entity.extension?.find(
        (extension) => extension.url === MATCH_PARAMETERS_URL,
      )?.valueReference?.reference;
      const patient =
        containedPatient(entity.reference) ?? containedPatient(extensionRef);
      return {
        submitted: patient
          ? [formatPatientName(patient.name), patient.birthDate]
              .filter(Boolean)
              .join(" - ")
          : "-",
        outcome,
        reference,
        groupId: card.group.id ?? "-",
      };
    });
  });
}

function OutcomeSummary({ rows }: { rows: OutcomeRow[] }) {
  const count = (bucket: GroupBucket) =>
    rows.filter((row) => row.outcome === bucket).length;
  const other = count("unknown");
  return (
    <section className="space-y-3 border-t pt-4">
      <h3 className="text-sm font-semibold">
        Outcome
        <span className="ml-2 text-sm font-normal text-muted-foreground">
          {`matched ${count("matched")}, non-matched ${count("non-matched")}, consent-constrained ${count("consent-constrained")}${other > 0 ? `, other ${other}` : ""}`}
        </span>
      </h3>
      <ClinicalTable
        columns={[
          { header: "Submitted member", accessor: (row) => row.submitted },
          { header: "Outcome", accessor: (row) => row.outcome },
          {
            header: "Member reference",
            accessor: (row) => row.reference,
            className: "font-mono text-xs break-all",
          },
          {
            header: "Group",
            accessor: (row) => row.groupId,
            className: "font-mono text-xs",
          },
        ]}
        data={rows}
        keyExtractor={(_, index) => index}
        emptyMessage="No member in the result Groups"
      />
    </section>
  );
}

function ResultFile({ url }: { url: string }) {
  const query = useNdjsonFile(url);
  const resources = query.data?.resources ?? [];
  const cards = resources.flatMap(cardsOf);
  const otherCount = resources.filter(
    (resource) =>
      !["Group", "Parameters"].includes(
        (resource as FhirResource).resourceType,
      ),
  ).length;
  const badLines = query.data?.badLines ?? [];
  return (
    <div className="space-y-4">
      <p className="font-mono text-xs text-muted-foreground break-all">{`GET ${url}`}</p>
      <QueryError error={query.error} />
      {badLines.length > 0 && (
        <p className="text-sm text-destructive">
          {`Lines that are not a JSON object: ${badLines.join(", ")}`}
        </p>
      )}
      {cards.length > 0 && (
        <>
          <OutcomeSummary rows={outcomeRows(cards)} />
          <section className="space-y-3 border-t pt-4">
            <h3 className="text-sm font-semibold">Groups</h3>
            <GroupsTable cards={cards} />
          </section>
        </>
      )}
      {query.isSuccess && cards.length === 0 && (
        <p className="text-sm text-muted-foreground">No Group in this file</p>
      )}
      {otherCount > 0 && (
        <p className="text-sm text-muted-foreground">
          {otherCount === 1
            ? "1 resource in this file is not a Group"
            : `${otherCount} resources in this file are not Groups`}
        </p>
      )}
    </div>
  );
}

/** The outcome of each submitted member, and one table row for each Group of the match result. */
export function MatchResult({ manifest }: { manifest: Manifest }) {
  const groupFiles = manifest.output.filter((file) => file.type === "Group");
  const files =
    groupFiles.length > 0
      ? groupFiles
      : manifest.output.filter((file) => file.type === "Parameters");
  if (files.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No Group or Parameters file in the manifest
      </p>
    );
  }
  return (
    <div className="space-y-4">
      {files.map((file) => (
        <ResultFile key={file.url} url={file.url} />
      ))}
    </div>
  );
}
