import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listJobs, type StoredJob, saveJob } from "@/lib/async-job";
import { useAsyncJob } from "./use-async-job";

const server = `${window.location.origin}/fhir`;
const job: StoredJob = {
  id: "job-1",
  kind: "provider-member-match",
  statusUrl: `${window.location.origin}/fhir/$export-poll-status?_jobId=1`,
  requestUrl: `${server}/Group/$provider-member-match`,
  startedAt: "2026-12-15T10:00:00.000Z",
};
const manifest = {
  transactionTime: "2026-12-15T10:00:00Z",
  request: job.requestUrl,
  requiresAccessToken: true,
  output: [{ type: "Group", url: `${server}/Binary/1` }],
};

const fetchMock = vi.fn();
type Answer = () => Response;

function answers(...list: Answer[]) {
  let index = 0;
  fetchMock.mockImplementation(async () => {
    const answer = list[Math.min(index, list.length - 1)];
    index++;
    return answer();
  });
}

const running =
  (headers: Record<string, string> = {}): Answer =>
  () =>
    new Response(null, { status: 202, headers });
const complete: Answer = () =>
  new Response(JSON.stringify(manifest), { status: 200 });

function renderJob(queryClient = new QueryClient(), onCancelled?: () => void) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return renderHook(() => useAsyncJob(job, onCancelled), { wrapper });
}

async function advance(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

function methods() {
  return fetchMock.mock.calls.map(
    (call) => (call[1] as RequestInit).method ?? "GET",
  );
}

describe("useAsyncJob", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    localStorage.setItem("fhir-server-url", server);
    sessionStorage.clear();
    saveJob(server, "", job);
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("polls 202, 202, 200 and gives complete with the manifest", async () => {
    answers(running({ "X-Progress": "50%" }), running(), complete);
    const { result } = renderJob();

    await advance(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current.state).toBe("running");
    expect(result.current.progress).toBe("50%");
    const headers = (fetchMock.mock.calls[0][1] as RequestInit)
      .headers as Headers;
    expect(headers.get("Accept")).toBe("application/json");

    await advance(1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await advance(2000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await vi.waitFor(() => expect(result.current.state).toBe("complete"));
    expect(result.current.manifest?.output).toEqual(manifest.output);
    expect(result.current.manifest?.error).toEqual([]);

    await advance(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("sends a status request at once on checkNow during a long Retry-After, and no extra one", async () => {
    answers(running({ "Retry-After": "120" }));
    const { result, unmount } = renderJob();
    await advance(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current.nextCheckAt).toBe(Date.now() + 120_000);

    await advance(60_000);
    act(() => result.current.checkNow());
    await advance(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await advance(119_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await advance(1000);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    unmount();
    await advance(600_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("asks again at once when a running job mounts again, not a complete one", async () => {
    answers(running({ "Retry-After": "120" }));
    const queryClient = new QueryClient();
    const first = renderJob(queryClient);
    await advance(0);
    first.unmount();
    await advance(60_000);

    const second = renderJob(queryClient);
    await advance(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    second.unmount();

    answers(complete);
    const third = renderJob(queryClient);
    await vi.waitFor(() => expect(third.result.current.state).toBe("complete"));
    third.unmount();
    renderJob(queryClient);
    await advance(0);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("gives cancelled on a DELETE and takes the job out of the store", async () => {
    let answerDelete = () => {};
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "DELETE"
        ? new Promise<Response>((resolve) => {
            answerDelete = () => resolve(new Response(null, { status: 202 }));
          })
        : running({ "Retry-After": "120" })(),
    );
    const onCancelled = vi.fn();
    const { result } = renderJob(undefined, onCancelled);
    await advance(0);

    act(() => result.current.cancel());
    await advance(0);
    expect(result.current.cancelling).toBe(true);
    expect(onCancelled).not.toHaveBeenCalled();
    answerDelete();
    await advance(0);

    expect(onCancelled).toHaveBeenCalledTimes(1);
    expect(result.current.cancelling).toBe(false);
    expect(methods()).toEqual(["GET", "DELETE"]);
    expect(fetchMock.mock.calls[1][0]).toBe(job.statusUrl);
    expect(result.current.state).toBe("cancelled");
    expect(listJobs(server, "")).toEqual([]);

    await advance(600_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("shows a refused DELETE as an error and keeps the job", async () => {
    answers(
      running({ "Retry-After": "120" }),
      () => new Response("{}", { status: 405 }),
    );
    const onCancelled = vi.fn();
    const { result } = renderJob(undefined, onCancelled);
    await advance(0);

    act(() => result.current.cancel());
    await advance(0);

    expect(onCancelled).not.toHaveBeenCalled();
    expect(result.current.state).toBe("running");
    expect(result.current.error).toMatchObject({ status: 405 });
    expect(listJobs(server, "")).toHaveLength(1);
  });

  it("gives failed with a plain text for a 404", async () => {
    answers(() => new Response("{}", { status: 404 }));
    const { result } = renderJob();
    await advance(0);

    expect(result.current.state).toBe("failed");
    expect(result.current.error).toMatchObject({
      status: 404,
      message: "The server does not know this job",
    });
    await advance(600_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps running after a 503 and shows its error, then gives complete", async () => {
    answers(() => new Response("{}", { status: 503 }), complete);
    const { result } = renderJob();
    await advance(0);

    expect(result.current.state).toBe("running");
    expect(result.current.error).toMatchObject({ status: 503 });

    await advance(1000);
    await vi.waitFor(() => expect(result.current.state).toBe("complete"));
    expect(result.current.error).toBeUndefined();
  });

  it.each([
    [429, 120],
    [503, 60],
  ])(
    "waits for the Retry-After of a %i answer (%i s)",
    async (status, seconds) => {
      answers(
        () =>
          new Response("{}", {
            status,
            headers: { "Retry-After": String(seconds) },
          }),
      );
      const before = Date.now();
      const { result } = renderJob();
      await advance(0);

      expect(result.current.state).toBe("running");
      const wait = (result.current.nextCheckAt ?? 0) - before;
      expect(wait).toBeGreaterThanOrEqual(seconds * 1000);
      expect(wait).toBeLessThan(seconds * 1000 + 1000);
    },
  );

  it("uses the backoff for a lost connection", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const before = Date.now();
    const { result } = renderJob();
    await advance(0);

    expect(result.current.state).toBe("running");
    expect((result.current.nextCheckAt ?? 0) - before).toBeLessThan(2000);
  });

  it("keeps running after a lost connection, then gives complete", async () => {
    let calls = 0;
    fetchMock.mockImplementation(async () => {
      calls++;
      if (calls === 1) throw new TypeError("Failed to fetch");
      return complete();
    });
    const { result } = renderJob();
    await advance(0);

    expect(result.current.state).toBe("running");
    expect(result.current.error).toMatchObject({ message: "Failed to fetch" });

    await advance(1000);
    await vi.waitFor(() => expect(result.current.state).toBe("complete"));
  });

  it("gives failed with the raw text for a 200 that is not a manifest", async () => {
    const outcome = JSON.stringify({
      resourceType: "OperationOutcome",
      issue: [{ severity: "error", code: "processing" }],
    });
    answers(() => new Response(outcome, { status: 200 }));
    const { result } = renderJob();
    await vi.waitFor(() => expect(result.current.state).toBe("failed"));

    expect(result.current.manifest).toBeUndefined();
    expect(result.current.error).toMatchObject({ body: outcome });
  });

  it("gives failed with the OperationOutcome for another error", async () => {
    const outcome = {
      resourceType: "OperationOutcome",
      issue: [{ severity: "error", code: "exception", diagnostics: "boom" }],
    };
    answers(() => new Response(JSON.stringify(outcome), { status: 500 }));
    const { result } = renderJob();
    await advance(0);

    expect(result.current.state).toBe("failed");
    expect(result.current.error).toMatchObject({
      status: 500,
      operationOutcome: outcome,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
