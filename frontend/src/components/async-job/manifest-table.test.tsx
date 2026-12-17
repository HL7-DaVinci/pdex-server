import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Manifest } from "@/lib/async-job";
import { ManifestTable } from "./manifest-table";

vi.mock("@/components/code-view", () => ({
  CodeView: ({
    value,
    language,
    label,
  }: {
    value: string;
    language: string;
    label: string;
  }) => (
    <section aria-label={label} data-language={language}>
      {value}
    </section>
  ),
}));

vi.mock("./ndjson-file", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ndjson-file")>()),
  NdjsonFile: ({ url }: { url: string }) => <p>{`file ${url}`}</p>,
}));

const fetchMock = vi.fn();
const fileUrl = "http://localhost:8080/files/matched";
const errUrl = "http://localhost:8080/files/err";
const statusUrl = "http://localhost:8080/fhir/$export-poll-status?_jobId=1";
const manifestText = '{ "transactionTime":"x",  "output" : [] }';
const fileText = '{ "id":"p1" }\nnot json\n\n';

const manifest: Manifest = {
  transactionTime: "2026-12-15T10:00:00Z",
  request: "http://localhost:8080/fhir/Group/$provider-member-match",
  requiresAccessToken: true,
  output: [
    { type: "Group", url: "http://localhost:8080/files/matched", count: 2 },
  ],
  error: [{ type: "OperationOutcome", url: "http://localhost:8080/files/err" }],
};

function renderTable(withRaw = true) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ManifestTable
        manifest={manifest}
        rawManifest={
          withRaw ? { url: statusUrl, text: manifestText } : undefined
        }
      />
    </QueryClientProvider>,
  );
}

const rawFileButton = () =>
  screen.getByRole("button", { name: `Raw ${fileUrl}` });
const rawManifestButton = () =>
  screen.getByRole("button", { name: "Raw manifest" });

describe("ManifestTable", () => {
  beforeEach(() => {
    localStorage.clear();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response(fileText));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the output and error rows with type, URL and count", () => {
    renderTable();

    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText("output")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Group")).toBeInTheDocument();
    expect(
      within(rows[0]).getByText("http://localhost:8080/files/matched"),
    ).toBeInTheDocument();
    expect(within(rows[0]).getByText("2")).toBeInTheDocument();
    expect(within(rows[1]).getByText("error")).toBeInTheDocument();
    expect(within(rows[1]).getByText("OperationOutcome")).toBeInTheDocument();
  });

  it("opens the file of a row", () => {
    renderTable();

    fireEvent.click(
      within(screen.getAllByRole("row")[2]).getByRole("button", {
        name: "Open http://localhost:8080/files/err",
      }),
    );

    expect(
      screen.getByText("file http://localhost:8080/files/err"),
    ).toBeInTheDocument();
  });

  it("keeps one raw view for the manifest and the files, exact text and GET line", async () => {
    renderTable();

    fireEvent.click(rawManifestButton());
    const view = screen.getByRole("region", { name: `Raw ${statusUrl}` });
    expect(view.textContent).toBe(manifestText);
    expect(view).toHaveAttribute("data-language", "json");
    expect(screen.getByText(`GET ${statusUrl}`)).toBeInTheDocument();

    fireEvent.click(rawFileButton());
    const fileView = await screen.findByRole("region", {
      name: `Raw ${fileUrl}`,
    });
    expect(await screen.findByText(/not json/)).toBeInTheDocument();
    expect(fileView.textContent).toBe(fileText);
    expect(fileView).toHaveAttribute("data-language", "plaintext");
    expect(screen.getByText(`GET ${fileUrl}`)).toBeInTheDocument();
    expect(screen.getAllByRole("region", { name: /^Raw http/ })).toHaveLength(
      1,
    );
    expect(fileView).toBe(view);

    fireEvent.click(rawManifestButton());
    const again = screen.getByRole("region", { name: `Raw ${statusUrl}` });
    expect(again.textContent).toBe(manifestText);
    expect(again).toBe(view);
    expect(screen.getAllByRole("region", { name: /^Raw http/ })).toHaveLength(
      1,
    );
  });

  it("closes the raw view on a click of the active raw button", () => {
    renderTable();

    fireEvent.click(rawManifestButton());
    fireEvent.click(rawManifestButton());
    expect(screen.queryByRole("region", { name: /^Raw http/ })).toBeNull();

    fireEvent.click(rawFileButton());
    expect(
      screen.getByRole("region", { name: `Raw ${fileUrl}` }),
    ).toBeInTheDocument();
    fireEvent.click(rawFileButton());
    expect(screen.queryByRole("region", { name: /^Raw http/ })).toBeNull();
  });

  it("marks the active button with aria-pressed", () => {
    renderTable();
    const openButton = () =>
      screen.getByRole("button", { name: `Open ${fileUrl}` });
    const pressed = () =>
      [rawManifestButton(), rawFileButton(), openButton()].map((b) =>
        b.getAttribute("aria-pressed"),
      );

    expect(pressed()).toEqual(["false", "false", "false"]);
    fireEvent.click(rawManifestButton());
    expect(pressed()).toEqual(["true", "false", "false"]);
    fireEvent.click(rawFileButton());
    expect(pressed()).toEqual(["false", "true", "false"]);
    fireEvent.click(openButton());
    expect(pressed()).toEqual(["false", "false", "true"]);
    fireEvent.click(openButton());
    expect(pressed()).toEqual(["false", "false", "false"]);
  });

  it("shows the parsed rows or the raw view, one at a time", () => {
    renderTable();

    fireEvent.click(rawFileButton());
    expect(
      screen.getByRole("region", { name: `Raw ${fileUrl}` }),
    ).toBeInTheDocument();

    fireEvent.click(
      within(screen.getAllByRole("row")[2]).getByRole("button", {
        name: `Open ${errUrl}`,
      }),
    );
    expect(screen.queryByRole("region", { name: /^Raw http/ })).toBeNull();
    expect(screen.getByText(`file ${errUrl}`)).toBeInTheDocument();

    fireEvent.click(rawManifestButton());
    expect(screen.queryByText(`file ${errUrl}`)).toBeNull();
    expect(
      screen.getByRole("region", { name: `Raw ${statusUrl}` }),
    ).toBeInTheDocument();
  });

  it("shows the error of a failed raw read under the GET line", async () => {
    fetchMock.mockImplementation(
      async () => new Response("{}", { status: 403 }),
    );
    renderTable();

    fireEvent.click(rawFileButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("403");
    const get = screen.getByText(`GET ${fileUrl}`);
    expect(
      get.compareDocumentPosition(screen.getByRole("alert")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows the empty text and Loading while the read of a second file has not answered", async () => {
    const otherUrl = "http://localhost:8080/files/other";
    const otherText = '{ "id":"p2" }\n';
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) === otherUrl) {
        await held;
        return new Response(otherText);
      }
      return new Response(fileText);
    });
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ManifestTable
          manifest={{
            ...manifest,
            output: [...manifest.output, { type: "Group", url: otherUrl }],
          }}
        />
      </QueryClientProvider>,
    );

    fireEvent.click(rawFileButton());
    const view = await screen.findByRole("region", { name: `Raw ${fileUrl}` });
    await waitFor(() => expect(view.textContent).toBe(fileText));
    expect(screen.queryByText("Loading")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: `Raw ${otherUrl}` }));
    expect(screen.getByText(`GET ${otherUrl}`)).toBeInTheDocument();
    const otherView = screen.getByRole("region", { name: `Raw ${otherUrl}` });
    expect(otherView.textContent).toBe("");
    expect(screen.getByText("Loading")).toBeInTheDocument();

    release();
    await waitFor(() => expect(otherView.textContent).toBe(otherText));
    expect(screen.queryByText("Loading")).toBeNull();
  });

  it("has no Raw manifest button without the status text", () => {
    renderTable(false);

    expect(screen.queryByRole("button", { name: "Raw manifest" })).toBeNull();
  });
});
