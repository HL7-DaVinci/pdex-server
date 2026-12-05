import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Provenance } from "fhir/r4";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecordSource } from "@/lib/member-record";
import { RecordSourceCell } from "./record-source";

const fetchMock = vi.fn<(url: string) => Promise<Response>>();

vi.mock("@/components/json-viewer-dialog", () => ({
  JsonViewerDialog: ({
    data,
  }: {
    data: { resourceType: string; id?: string };
  }) => <p>{`viewer ${data.resourceType}/${data.id}`}</p>,
}));

const PROVENANCE: Provenance = {
  resourceType: "Provenance",
  id: "prov1",
  target: [],
  recorded: "2024-03-05T10:00:00Z",
  agent: [],
};

type SourceInput = Omit<RecordSource, "provenance"> &
  Partial<Pick<RecordSource, "provenance">>;

function renderCell(inputs: SourceInput[], available = true) {
  const sources = inputs.map((input) => ({
    provenance: PROVENANCE,
    ...input,
  }));
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <RecordSourceCell sources={sources} available={available} />
      </QueryClientProvider>,
    ),
  };
}

describe("RecordSourceCell", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("says when the sources are not available", () => {
    renderCell([], false);
    expect(screen.getByText("Source not available")).toBeInTheDocument();
  });

  it("says when no source is recorded", () => {
    renderCell([]);
    expect(screen.getByText("No source recorded")).toBeInTheDocument();
  });

  it("shows the author and the transmitter in one line", () => {
    renderCell([
      { role: "author", who: { display: "Dr. Who" } },
      { role: "transmitter", who: { display: "Acme Health" } },
    ]);
    expect(screen.getByTestId("source-line")).toHaveTextContent(
      "Dr. Who, sent by Acme Health",
    );
  });

  it("shows a transmitter alone as Sent by", () => {
    renderCell([{ role: "transmitter", who: { display: "Acme Health" } }]);
    expect(screen.getByTestId("source-line")).toHaveTextContent(
      "Sent by Acme Health",
    );
  });

  it("reads the name by id when the agent has no display", async () => {
    fetchMock.mockImplementation(async (url) =>
      String(url).endsWith("/Organization/o1")
        ? new Response(
            JSON.stringify({ resourceType: "Organization", name: "Org One" }),
          )
        : new Response(null, { status: 404 }),
    );
    renderCell([{ role: "author", who: { reference: "Organization/o1" } }]);
    expect(await screen.findByText("Org One")).toBeInTheDocument();
  });

  it("shows the reference text when the read fails", async () => {
    renderCell([{ role: "author", who: { reference: "Organization/gone" } }]);
    expect(await screen.findByText("Organization/gone")).toBeInTheDocument();
  });

  it("opens the full list with the role, the date, and the format", () => {
    renderCell([
      {
        role: "author",
        who: { display: "Dr. Who" },
        recorded: "2024-03-05T10:00:00Z",
        format: "HL7 V2",
      },
      { role: "transmitter", who: { display: "Acme Health" } },
    ]);
    expect(screen.queryByRole("list")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All sources" }));
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("author");
    expect(items[0]).toHaveTextContent("Dr. Who");
    expect(items[0]).toHaveTextContent("03/05/2024");
    expect(items[0]).toHaveTextContent("HL7 V2");
    expect(items[1]).toHaveTextContent("transmitter");
    expect(items[1]).not.toHaveTextContent("Sent by");
    expect(items[0]).toHaveTextContent("Provenance/prov1");
    fireEvent.click(
      screen.getAllByRole("button", {
        name: "View JSON of Provenance/prov1",
      })[0],
    );
    expect(screen.getByText("viewer Provenance/prov1")).toBeInTheDocument();
  });

  it("shows the role and the agent of a Provenance with no id", () => {
    const { id: _id, ...noId } = PROVENANCE;
    renderCell([
      {
        role: "author",
        who: { display: "Dr. Who" },
        provenance: noId,
      },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "All sources" }));
    const [item] = screen.getAllByRole("listitem");
    expect(item).toHaveTextContent("author");
    expect(item).toHaveTextContent("Dr. Who");
    expect(item).toHaveTextContent("Provenance");
    expect(item).not.toHaveTextContent("undefined");
    expect(item).not.toHaveTextContent("Provenance/");
  });

  it("shows the reference text after the name, in the summary line", () => {
    renderCell([
      {
        role: "author",
        who: {
          reference: "Organization/provider-a",
          display: "Riverbend Family Medicine",
        },
      },
    ]);
    expect(screen.getByTestId("source-line")).toHaveTextContent(
      "Riverbend Family Medicine",
    );
    expect(screen.getByTestId("source-line").textContent).toBe(
      "Riverbend Family Medicine Organization/provider-a",
    );
    expect(screen.getByText("Organization/provider-a")).toHaveClass(
      "font-mono",
      "text-xs",
      "text-muted-foreground",
    );
  });

  it("shows a display with no reference as the name only", () => {
    renderCell([{ role: "author", who: { display: "Dr. Who" } }]);
    expect(screen.getByTestId("source-line")).toHaveTextContent(/^Dr\. Who$/);
  });

  it("shows the reference text one time when the name read fails", async () => {
    const { queryClient } = renderCell([
      { role: "author", who: { reference: "Organization/gone" } },
    ]);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.getAllByText("Organization/gone")).toHaveLength(1);
  });

  it.each([
    "http://host/fhir/Organization/o1",
    "urn:uuid:11111111-1111-1111-1111-111111111111",
  ])("shows %s as text with no request and no link", (reference) => {
    renderCell([{ role: "author", who: { reference } }]);
    expect(screen.getAllByText(reference)).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
