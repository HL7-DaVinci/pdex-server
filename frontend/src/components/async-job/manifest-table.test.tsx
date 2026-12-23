import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Manifest } from "@/lib/async-job";
import { createAppQueryClient } from "@/lib/query-client";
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

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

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
    expect(screen.queryByText("Loading...")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: `Raw ${otherUrl}` }));
    expect(screen.getByText(`GET ${otherUrl}`)).toBeInTheDocument();
    const otherView = screen.getByRole("region", { name: `Raw ${otherUrl}` });
    expect(otherView.textContent).toBe("");
    expect(screen.getByText("Loading...")).toBeInTheDocument();

    release();
    await waitFor(() => expect(otherView.textContent).toBe(otherText));
    expect(screen.queryByText("Loading...")).toBeNull();
  });

  it("has no Raw manifest button without the status text", () => {
    renderTable(false);

    expect(screen.queryByRole("button", { name: "Raw manifest" })).toBeNull();
  });

  describe("Download", () => {
    const createObjectURL = vi.fn(() => "blob:file");
    const revokeObjectURL = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    let saved: { name: string; href: string }[];

    const downloadButton = (url = fileUrl) =>
      screen.getByRole("button", { name: `Download ${url}` });
    const renderWithAppClient = (output = manifest.output) =>
      render(
        <QueryClientProvider client={createAppQueryClient()}>
          <ManifestTable manifest={{ ...manifest, output }} />
        </QueryClientProvider>,
      );

    beforeEach(() => {
      saved = [];
      createObjectURL.mockClear();
      revokeObjectURL.mockClear();
      vi.mocked(toast.error).mockClear();
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
        function (this: HTMLAnchorElement) {
          saved.push({ name: this.download, href: this.href });
        },
      );
    });

    afterEach(() => {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
      vi.restoreAllMocks();
    });

    it("saves the exact text with the Accept header and a file name", async () => {
      renderTable();

      fireEvent.click(downloadButton());

      await waitFor(() => expect(saved).toHaveLength(1));
      expect(saved[0]).toEqual({
        name: "Group-matched.ndjson",
        href: "blob:file",
      });
      const blob = (createObjectURL.mock.calls[0] as unknown as [Blob])[0];
      expect(blob.type).toBe("application/fhir+ndjson");
      expect(await blob.text()).toBe(fileText);
      const init = fetchMock.mock.calls[0][1] as RequestInit;
      expect(new Headers(init.headers).get("Accept")).toBe(
        "application/fhir+ndjson",
      );
    });

    it("revokes the object URL later, not at once", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout"] });
      try {
        renderTable();
        fireEvent.click(downloadButton());
        await vi.waitFor(() => expect(saved).toHaveLength(1));
        expect(revokeObjectURL).not.toHaveBeenCalled();
        vi.runAllTimers();
        expect(revokeObjectURL).toHaveBeenCalledWith("blob:file");
      } finally {
        vi.useRealTimers();
      }
    });

    it("does not read again a file that the Raw view has read", async () => {
      renderTable();

      fireEvent.click(rawFileButton());
      await screen.findByText(/not json/);
      fireEvent.click(downloadButton());

      await waitFor(() => expect(saved).toHaveLength(1));
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("does not open or close a view", async () => {
      renderTable();

      fireEvent.click(downloadButton());
      await waitFor(() => expect(saved).toHaveLength(1));
      expect(downloadButton()).not.toHaveAttribute("aria-pressed");
      expect(screen.queryByRole("region", { name: /^Raw http/ })).toBeNull();

      fireEvent.click(rawManifestButton());
      fireEvent.click(downloadButton());
      await waitFor(() => expect(saved).toHaveLength(2));
      expect(
        screen.getByRole("region", { name: `Raw ${statusUrl}` }),
      ).toBeInTheDocument();
    });

    it("reports a failed read one time and saves nothing", async () => {
      fetchMock.mockImplementation(
        async () => new Response("{}", { status: 403 }),
      );
      renderWithAppClient();

      fireEvent.click(downloadButton());

      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      await waitFor(() => expect(downloadButton()).toBeEnabled());
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(saved).toHaveLength(0);
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it("leaves the query string out of the file name", async () => {
      const url = "http://localhost:8080/files/e01e7a02?token=abc#x";
      renderWithAppClient([{ type: "Condition", url }]);

      fireEvent.click(downloadButton(url));

      await waitFor(() => expect(saved).toHaveLength(1));
      expect(saved[0].name).toBe("Condition-e01e7a02.ndjson");
    });

    it("gives the fallback name for a URL with no last segment", async () => {
      const url = "http://localhost:8080/";
      renderWithAppClient([{ type: "Condition", url }]);

      fireEvent.click(downloadButton(url));

      await waitFor(() => expect(saved).toHaveLength(1));
      expect(saved[0].name).toBe("Condition-file.ndjson");
    });

    it("does not add the extension twice", async () => {
      const url = "http://localhost:8080/files/1.Patient.NDJSON";
      renderWithAppClient([{ type: "Patient", url }]);

      fireEvent.click(downloadButton(url));

      await waitFor(() => expect(saved).toHaveLength(1));
      expect(saved[0].name).toBe("Patient-1.Patient.ndjson");
    });

    it("reports a 401 one time and saves nothing", async () => {
      fetchMock.mockImplementation(
        async () => new Response("{}", { status: 401 }),
      );
      renderWithAppClient();

      fireEvent.click(downloadButton());

      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      await waitFor(() => expect(downloadButton()).toBeEnabled());
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(vi.mocked(toast.error).mock.calls[0][0]).toBe(
        `GET ${fileUrl} failed (401)`,
      );
      expect(saved).toHaveLength(0);
    });

    it("disables only the button of the file that loads", async () => {
      const otherUrl = "http://localhost:8080/files/other";
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
        if (String(input) === fileUrl) await held;
        return new Response(fileText);
      });
      renderWithAppClient([
        ...manifest.output,
        { type: "Group", url: otherUrl },
      ]);

      fireEvent.click(downloadButton());

      await waitFor(() => expect(downloadButton()).toBeDisabled());
      expect(downloadButton(otherUrl)).toBeEnabled();
      release();
      await waitFor(() => expect(downloadButton()).toBeEnabled());
    });
  });
});
