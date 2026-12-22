import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Manifest } from "@/lib/async-job";
import { MatchResult } from "./match-result";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    params,
    children,
  }: {
    params: { groupId: string };
    children: ReactNode;
  }) => <a href={`/provider/groups/${params.groupId}`}>{children}</a>,
}));

const EXAMPLES = resolve(
  import.meta.dirname,
  "../../../../server/src/main/resources/ig-examples",
);
const example = (name: string) =>
  readFileSync(resolve(EXAMPLES, `${name}.json`), "utf8");

const server = `${window.location.origin}/fhir`;
const fetchMock = vi.fn();

function manifest(output: Manifest["output"]): Manifest {
  return {
    transactionTime: "2026-12-15T10:00:00Z",
    request: `${server}/Group/$provider-member-match`,
    requiresAccessToken: false,
    output,
    error: [],
  };
}

function renderResult(value: Manifest) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MatchResult manifest={value} />
    </QueryClientProvider>,
  );
}

function ndjson(...lines: string[]) {
  return lines.map((line) => JSON.stringify(JSON.parse(line))).join("\n");
}

describe("MatchResult", () => {
  beforeEach(() => {
    localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const groupRows = async () =>
    within((await screen.findAllByRole("table"))[1]).getAllByRole("row");

  it("shows one table row for each Group of the IG examples", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        ndjson(
          example("Group-example-provider-matched-group"),
          example("Group-example-provider-nomatch-group"),
          example("Group-example-provider-consent-constrained-group"),
        ),
      ),
    );
    renderResult(manifest([{ type: "Group", url: `${server}/Binary/groups` }]));

    const cards = (await groupRows()).slice(1);
    expect(cards).toHaveLength(3);
    expect(within(cards[0]).getByText("matched")).toBeInTheDocument();
    expect(
      within(cards[0]).getByText("example-provider-matched-group"),
    ).toBeInTheDocument();
    expect(within(cards[0]).getByText("match")).toBeInTheDocument();
    expect(within(cards[0]).getByText("1")).toBeInTheDocument();
    expect(within(cards[0]).getByRole("link")).toHaveAttribute(
      "href",
      "/provider/groups/example-provider-matched-group",
    );
    expect(within(cards[1]).getByText("non-matched")).toBeInTheDocument();
    expect(within(cards[1]).getByText("1")).toBeInTheDocument();
    expect(within(cards[1]).getByRole("link")).toHaveAttribute(
      "href",
      "/provider/groups/example-provider-nomatch-group",
    );
    expect(
      within(cards[2]).getByText("consent-constrained"),
    ).toBeInTheDocument();
    const headers = (fetchMock.mock.calls[0][1] as RequestInit)
      .headers as Headers;
    expect(headers.get("Accept")).toBe("application/fhir+ndjson");
  });

  it("shows the outcome counts and one table row for each member", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        ndjson(
          example("Group-example-provider-matched-group"),
          example("Group-example-provider-nomatch-group"),
        ),
      ),
    );
    renderResult(manifest([{ type: "Group", url: `${server}/Binary/groups` }]));

    expect(
      await screen.findByText(
        "matched 1, non-matched 1, consent-constrained 0",
      ),
    ).toBeInTheDocument();
    const rows = within(screen.getAllByRole("table")[0]).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(
      within(rows[1]).getByText("Patient/payer-member-001"),
    ).toBeInTheDocument();
    expect(
      within(rows[1]).getByText("Johnson, Robert - 1965-03-15"),
    ).toBeInTheDocument();
    expect(within(rows[2]).getByText("#prov-patient-2")).toBeInTheDocument();
    expect(within(rows[2]).getByText("non-matched")).toBeInTheDocument();
    expect(
      within(rows[2]).getByText("Smith, Jane - 1978-06-22"),
    ).toBeInTheDocument();
  });

  it("takes the submitted member from the match-parameters extension when the reference is not contained", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          resourceType: "Group",
          id: "g-ext",
          type: "person",
          actual: true,
          code: {
            coding: [
              {
                system:
                  "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/PdexMultiMemberMatchResultCS",
                code: "match",
              },
            ],
          },
          contained: [
            {
              resourceType: "Patient",
              id: "req-patient-1",
              name: [{ family: "Okafor", given: ["Ada"] }],
              birthDate: "1980-01-02",
            },
          ],
          member: [
            {
              entity: {
                extension: [
                  {
                    url: "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/base-ext-match-parameters",
                    valueReference: { reference: "#req-patient-1" },
                  },
                ],
                reference: "Patient/member-1",
              },
            },
          ],
        }),
      ),
    );
    renderResult(manifest([{ type: "Group", url: `${server}/Binary/g` }]));

    const rows = within((await screen.findAllByRole("table"))[0]).getAllByRole(
      "row",
    );
    expect(within(rows[1]).getByText("Okafor, Ada - 1980-01-02")).toBeVisible();
    expect(within(rows[1]).getByText("Patient/member-1")).toBeVisible();
  });

  it("counts members of a Group with an unknown bucket as other", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          resourceType: "Group",
          id: "g-x",
          type: "person",
          actual: true,
          member: [{ entity: { reference: "Patient/p1" } }],
        }),
      ),
    );
    renderResult(manifest([{ type: "Group", url: `${server}/Binary/g` }]));

    expect(
      await screen.findByText(
        "matched 0, non-matched 0, consent-constrained 0, other 1",
      ),
    ).toBeInTheDocument();
  });

  it("shows a Group of an unknown profile in an Other row", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          resourceType: "Group",
          id: "g-x",
          type: "person",
          actual: true,
        }),
      ),
    );
    renderResult(manifest([{ type: "Group", url: `${server}/Binary/g` }]));

    const [card] = (await groupRows()).slice(1);
    expect(within(card).getByText("Other")).toBeInTheDocument();
  });

  it("takes the bucket of a Parameters Group from the parameter name", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          resourceType: "Parameters",
          parameter: [
            {
              name: "MatchedMembers",
              resource: {
                resourceType: "Group",
                id: "g-m",
                type: "person",
                actual: true,
              },
            },
          ],
        }),
      ),
    );
    renderResult(manifest([{ type: "Parameters", url: `${server}/Binary/p` }]));

    const [card] = (await groupRows()).slice(1);
    expect(within(card).getByRole("link")).toHaveAttribute(
      "href",
      "/provider/groups/g-m",
    );
  });

  it("shows no Open Group link for a Group with no id", async () => {
    const { id: _id, ...noId } = JSON.parse(
      example("Group-example-provider-nomatch-group"),
    );
    fetchMock.mockResolvedValue(new Response(JSON.stringify(noId)));
    renderResult(manifest([{ type: "Group", url: `${server}/Binary/g` }]));

    const [card] = (await groupRows()).slice(1);
    expect(within(card).getByText("non-matched")).toBeInTheDocument();
    expect(within(card).queryByRole("link")).toBeNull();
  });

  it("counts the lines of a Group file that are not Groups", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        ndjson(
          example("Group-example-provider-matched-group"),
          '{"resourceType":"Patient","id":"p1"}',
          '{"resourceType":"OperationOutcome","issue":[]}',
        ),
      ),
    );
    renderResult(manifest([{ type: "Group", url: `${server}/Binary/g` }]));

    expect(
      await screen.findByText("2 resources in this file are not Groups"),
    ).toBeInTheDocument();
  });

  it("counts one line that is not a Group in the singular", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        ndjson(
          example("Group-example-provider-matched-group"),
          '{"resourceType":"Patient","id":"p1"}',
        ),
      ),
    );
    renderResult(manifest([{ type: "Group", url: `${server}/Binary/g` }]));

    expect(
      await screen.findByText("1 resource in this file is not a Group"),
    ).toBeInTheDocument();
  });

  it("reads a Parameters file only when no Group file is given", async () => {
    const group = JSON.parse(example("Group-example-provider-matched-group"));
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          resourceType: "Parameters",
          parameter: [{ name: "MatchedMembers", resource: group }],
        }),
      ),
    );
    renderResult(
      manifest([
        { type: "Parameters", url: `${server}/Binary/p` },
        { type: "OperationOutcome", url: `${server}/Binary/o` },
      ]),
    );

    const [card] = (await groupRows()).slice(1);
    expect(within(card).getByText("MatchedMembers")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows the issues of the error file under the result files", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/errors")
        ? new Response(
            JSON.stringify({
              resourceType: "OperationOutcome",
              issue: [
                {
                  severity: "information",
                  code: "not-found",
                  diagnostics: "MemberBundle 1: no match",
                },
              ],
            }),
          )
        : new Response(example("Group-example-provider-matched-group")),
    );
    renderResult({
      ...manifest([{ type: "Group", url: `${server}/Binary/groups` }]),
      error: [{ type: "OperationOutcome", url: `${server}/Binary/errors` }],
    });

    expect(
      await screen.findByRole("heading", { name: "Issues in the error file" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("MemberBundle 1: no match"),
    ).toBeInTheDocument();
    expect(screen.getByText("not-found")).toBeInTheDocument();
  });

  it("shows the issues also when the manifest has no Group or Parameters file", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          resourceType: "OperationOutcome",
          issue: [{ severity: "error", code: "invalid", diagnostics: "Why" }],
        }),
      ),
    );
    renderResult({
      ...manifest([]),
      error: [{ type: "OperationOutcome", url: `${server}/Binary/errors` }],
    });

    expect(
      screen.getByText("No Group or Parameters file in the manifest"),
    ).toBeInTheDocument();
    expect(await screen.findByText("Why")).toBeInTheDocument();
  });

  it("shows no issues section for a manifest with no error file", async () => {
    fetchMock.mockResolvedValue(
      new Response(example("Group-example-provider-matched-group")),
    );
    renderResult(manifest([{ type: "Group", url: `${server}/Binary/groups` }]));
    await screen.findAllByRole("table");

    expect(screen.queryByText("Issues in the error file")).toBeNull();
  });
});
