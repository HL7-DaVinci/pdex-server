import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { formatInstant } from "@/lib/clinical-formatters";
import { Route } from "./index";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ options }),
  Link: ({
    to,
    params,
    children,
  }: {
    to: string;
    params?: { groupId?: string };
    children: ReactNode;
  }) => <a href={to.replace("$groupId", params?.groupId ?? "")}>{children}</a>,
}));

vi.hoisted(() => {
  window.APP_CONFIG = { proxy: { passthrough: false }, login: {} };
});

const IG_EXAMPLES = resolve(
  import.meta.dirname,
  "../../../../../server/src/main/resources/ig-examples",
);
const readGroup = (name: string) =>
  JSON.parse(readFileSync(resolve(IG_EXAMPLES, name), "utf8"));
const matched = readGroup("Group-example-provider-matched-group.json");
const noMatch = readGroup("Group-example-provider-nomatch-group.json");

const fetchMock = vi.fn(
  async (_url: string) =>
    new Response(
      JSON.stringify({
        resourceType: "Bundle",
        type: "searchset",
        total: 2,
        entry: [{ resource: matched }, { resource: noMatch }],
      }),
    ),
);

function renderSearch() {
  const GroupSearch = Route.options.component as ComponentType;
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <GroupSearch />
    </QueryClientProvider>,
  );
}

function groupRequests() {
  return fetchMock.mock.calls
    .map(([url]) => new URL(url, window.location.origin))
    .filter((url) => url.pathname.endsWith("/Group"));
}

describe("Group search", () => {
  beforeEach(() => {
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
  });

  it("shows a row for each Group, with the id as a link to the Group page", async () => {
    renderSearch();

    const link = await screen.findByRole("link", {
      name: "example-provider-matched-group",
    });
    expect(link).toHaveAttribute(
      "href",
      "/provider/groups/example-provider-matched-group",
    );
    const row = link.closest("tr") as HTMLElement;
    expect(
      within(row).getByText(
        "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/PdexMultiMemberMatchResultCS|match",
      ),
    ).toBeInTheDocument();
    expect(
      within(row).getByText(
        "http://example.org/payer/match-groups|MTG-2024-12-16-001",
      ),
    ).toBeInTheDocument();
    expect(within(row).getByText("1")).toBeInTheDocument();
    expect(
      within(row).getByText(formatInstant("2024-12-16T10:00:00Z")),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "example-provider-nomatch-group" }),
    ).toBeInTheDocument();
  });

  it("sends the filters as typed and leaves out an empty filter", async () => {
    renderSearch();
    await screen.findByRole("link", { name: "example-provider-matched-group" });
    expect(groupRequests()[0].searchParams.has("identifier")).toBe(false);
    expect(groupRequests()[0].searchParams.has("code")).toBe(false);

    fireEvent.change(screen.getByLabelText("identifier"), {
      target: { value: "http://example.org/payer/match-groups|MTG-1" },
    });
    fireEvent.change(screen.getByLabelText("code"), {
      target: { value: "match" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));

    await vi.waitFor(() => expect(groupRequests()).toHaveLength(2));
    const params = groupRequests()[1].searchParams;
    expect(params.get("identifier")).toBe(
      "http://example.org/payer/match-groups|MTG-1",
    );
    expect(params.get("code")).toBe("match");

    fireEvent.change(screen.getByLabelText("code"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));

    await vi.waitFor(() => expect(groupRequests()).toHaveLength(3));
    expect(groupRequests()[2].searchParams.has("code")).toBe(false);
  });
});
