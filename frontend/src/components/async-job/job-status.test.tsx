import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listJobs, type StoredJob, saveJob } from "@/lib/async-job";
import { JobStatus } from "./job-status";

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

const server = `${window.location.origin}/fhir`;
const job: StoredJob = {
  id: "job-1",
  kind: "davinci-data-export",
  statusUrl: `${window.location.origin}/fhir/$export-poll-status?_jobId=1`,
  requestUrl: `${server}/Group/1/$davinci-data-export`,
  startedAt: "2026-12-15T10:00:00.000Z",
};
const fetchMock = vi.fn();

function renderStatus(onRemoved?: () => void, children?: () => ReactNode) {
  const queryClient = new QueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <JobStatus job={job} onRemoved={onRemoved}>
        {children}
      </JobStatus>
    </QueryClientProvider>,
  );
}

describe("JobStatus", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("fhir-server-url", server);
    sessionStorage.clear();
    saveJob(server, "", job);
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a running job with its progress and the actions", async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(null, {
          status: 202,
          headers: { "Retry-After": "120", "X-Progress": "3 of 10" },
        }),
    );
    renderStatus();

    expect(await screen.findByText("3 of 10")).toBeInTheDocument();
    expect(screen.getByText("running")).toBeInTheDocument();
    expect(screen.getByText(job.statusUrl)).toBeInTheDocument();
    expect(screen.getByText(/^Next request/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check now" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
    fetchMock.mockImplementation(() => new Promise<Response>(() => {}));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled(),
    );
    expect(screen.getByRole("button", { name: "Remove" })).toBeEnabled();
  });

  it("removes a job whose status URL cannot be reached", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const onRemoved = vi.fn();
    renderStatus(onRemoved);

    expect(await screen.findByText("Failed to fetch")).toBeInTheDocument();
    expect(screen.getByText("running")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    expect(listJobs(server, "")).toEqual([]);
    expect(onRemoved).toHaveBeenCalledTimes(1);
  });

  it("shows a failed job and removes it with no request", async () => {
    fetchMock.mockImplementation(
      async () => new Response("{}", { status: 404 }),
    );
    const onRemoved = vi.fn();
    renderStatus(onRemoved);

    expect(
      await screen.findByText("The server does not know this job"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    expect(listJobs(server, "")).toEqual([]);
    expect(onRemoved).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows a later status error in place of a refused cancel", async () => {
    let calls = 0;
    fetchMock.mockImplementation(async () => {
      calls++;
      if (calls === 1) {
        return new Response(null, {
          status: 202,
          headers: { "Retry-After": "120" },
        });
      }
      if (calls === 2) return new Response("{}", { status: 405 });
      return new Response("{}", { status: 404 });
    });
    renderStatus();

    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("405");
    fireEvent.click(screen.getByRole("button", { name: "Check now" }));

    expect(
      await screen.findByText("The server does not know this job"),
    ).toHaveRole("alert");
    expect(screen.queryByText(/405/)).toBeNull();
  });

  it("shows the raw text of a 200 that is not a manifest", async () => {
    const text = '{"output":{"type":"Patient"}}';
    fetchMock.mockImplementation(async () => new Response(text));
    renderStatus();

    expect(await screen.findByText("failed")).toBeInTheDocument();
    expect(screen.getByLabelText("Status answer body").textContent).toBe(text);
  });

  it("shows the body of a failed job also when an OperationOutcome is present", async () => {
    const text = '{"resourceType":"OperationOutcome","issue":[]}';
    fetchMock.mockImplementation(
      async () => new Response(text, { status: 500 }),
    );
    renderStatus();

    expect(await screen.findByText("failed")).toBeInTheDocument();
    expect(screen.getByLabelText("Status answer body").textContent).toBe(text);
    expect(screen.getByRole("button", { name: /json/i })).toBeInTheDocument();
  });

  it("shows the manifest of a complete job", async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            transactionTime: "2026-12-15T10:00:00Z",
            request: job.requestUrl,
            requiresAccessToken: true,
            output: [{ type: "Patient", url: `${server}/Binary/f1` }],
          }),
        ),
    );
    renderStatus();

    expect(await screen.findByText(`${server}/Binary/f1`)).toBeInTheDocument();
    expect(screen.getByText("complete")).toBeInTheDocument();
  });

  it("shows the exact text of the status answer under Raw manifest", async () => {
    const text = `{ "transactionTime":"2026-12-15T10:00:00Z",\n  "request" : "${job.requestUrl}",  "requiresAccessToken":true,\n"output":[{"type":"Patient","url":"${server}/Binary/f1"}] }`;
    fetchMock.mockImplementation(async () => new Response(text));
    renderStatus();

    const button = await screen.findByRole("button", {
      name: "Raw manifest",
    });
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByLabelText(`Raw ${job.statusUrl}`)).toBeNull();
    fireEvent.click(button);

    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(`GET ${job.statusUrl}`)).toBeInTheDocument();
    const view = screen.getByLabelText(`Raw ${job.statusUrl}`);
    expect(view.textContent).toBe(text);
    expect(view).toHaveAttribute("data-language", "json");
  });

  it("shows the children before the manifest table", async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            transactionTime: "2026-12-15T10:00:00Z",
            request: job.requestUrl,
            requiresAccessToken: true,
            output: [{ type: "Patient", url: `${server}/Binary/f1` }],
          }),
        ),
    );
    renderStatus(undefined, () => <p>child content</p>);

    const heading = await screen.findByRole("heading", {
      name: "Manifest files",
    });
    const child = screen.getByText("child content");
    expect(
      child.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
