import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Route } from "./$groupId";

const params = vi.hoisted(() => ({ groupId: "" }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ options }),
  useParams: () => params,
}));

vi.hoisted(() => {
  window.APP_CONFIG = { proxy: { passthrough: false }, login: {} };
});

const matched = JSON.parse(
  readFileSync(
    resolve(
      import.meta.dirname,
      "../../../../../server/src/main/resources/ig-examples/Group-example-provider-matched-group.json",
    ),
    "utf8",
  ),
);

function renderPage(groupId: string) {
  params.groupId = groupId;
  const GroupPage = Route.options.component as ComponentType;
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <GroupPage />
    </QueryClientProvider>,
  );
}

describe("Group page", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith(`/Group/${matched.id}`)
          ? new Response(JSON.stringify(matched))
          : new Response(
              JSON.stringify({
                resourceType: "OperationOutcome",
                issue: [
                  {
                    severity: "error",
                    code: "not-found",
                    diagnostics: "Resource Group/missing is not known",
                  },
                ],
              }),
              { status: 404 },
            ),
      ),
    );
  });

  it("shows the members of the IG example matched Group", async () => {
    renderPage(matched.id);

    const entity = await screen.findByText("Patient/payer-member-001");
    const row = entity.closest("tr") as HTMLElement;
    expect(within(row).getByText("false")).toBeInTheDocument();
    expect(
      within(row).getByText("base-ext-match-parameters: #prov-patient-1"),
    ).toBeInTheDocument();
  });

  it("shows the id, code, identifiers, managing entity and characteristics", async () => {
    renderPage(matched.id);

    expect(
      await screen.findByRole("heading", { name: `Group/${matched.id}` }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "http://example.org/payer/match-groups|MTG-2024-12-16-001",
      ),
    ).toBeInTheDocument();
    // The identifier of the Group and the value of its characteristic
    expect(
      screen.getAllByText("http://hl7.org/fhir/sid/us-npi|1982947230"),
    ).toHaveLength(2);
    expect(screen.getByText("Organization/Payer1")).toBeInTheDocument();
    expect(
      screen.getAllByText(
        "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/PdexMultiMemberMatchResultCS|match",
      ),
    ).toHaveLength(2);
    expect(
      screen.getByRole("button", { name: `View JSON of Group/${matched.id}` }),
    ).toBeInTheDocument();
  });

  it("shows the error of a 404", async () => {
    renderPage("missing");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Resource Group/missing is not known",
    );
  });

  it("encodes the Group id in the request path", async () => {
    renderPage("a/b c");

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    const url = vi.mocked(fetch).mock.calls[0][0] as string;
    expect(url).toMatch(/\/Group\/a%2Fb%20c$/);
  });
});
