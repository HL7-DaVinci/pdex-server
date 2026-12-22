import type { Parameters } from "fhir/r4";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  listJobs,
  parseManifest,
  parseNdjson,
  removeJob,
  retryDelayMs,
  type StoredJob,
  saveJob,
  startAsyncJob,
} from "./async-job";

describe("retryDelayMs", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads Retry-After as seconds", () => {
    expect(retryDelayMs("5", 0)).toBe(5000);
    expect(retryDelayMs("120", 3)).toBe(120_000);
  });

  it("reads Retry-After as an HTTP date", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T10:00:00Z"));
    expect(retryDelayMs("Tue, 15 Dec 2026 10:00:20 GMT", 0)).toBe(20_000);
  });

  it("doubles from 1 s with no Retry-After, up to 30 s", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map((n) => retryDelayMs(null, n))).toEqual([
      1000, 2000, 4000, 8000, 16_000, 30_000, 30_000,
    ]);
    expect(retryDelayMs("soon", 1)).toBe(2000);
  });

  it("waits at least 1 s for a Retry-After of 0 or a past date", () => {
    expect(retryDelayMs("0", 0)).toBe(1000);
    expect(retryDelayMs("Mon, 01 Jan 2024 00:00:00 GMT", 0)).toBe(1000);
  });
});

describe("parseNdjson", () => {
  it("lists a line that is not a JSON object by line number and keeps the others", () => {
    const text = [
      '{"resourceType":"Patient","id":"1"}',
      "not json",
      "",
      "null",
      '{"resourceType":"Patient","id":"2"}',
      "",
    ].join("\n");

    expect(parseNdjson(text)).toEqual({
      resources: [
        { resourceType: "Patient", id: "1" },
        { resourceType: "Patient", id: "2" },
      ],
      badLines: [2, 4],
    });
  });
});

describe("parseManifest", () => {
  it("gives an empty error list when error is absent", () => {
    const manifest = parseManifest(
      JSON.stringify({
        transactionTime: "2026-12-15T10:00:00Z",
        request: "http://localhost:8080/fhir/Group/1/$davinci-data-export",
        requiresAccessToken: true,
        output: [{ type: "Patient", url: "http://localhost:8080/f/1" }],
      }),
    );

    expect(manifest.error).toEqual([]);
    expect(manifest.output).toEqual([
      { type: "Patient", url: "http://localhost:8080/f/1" },
    ]);
  });

  it("throws for a body that is not a JSON object, with the raw text", () => {
    expect(() => parseManifest("")).toThrow();
    expect(() => parseManifest("[]")).toThrow();
    const outcome = '{"resourceType":"OperationOutcome","issue":[]}';
    expect(() => parseManifest(outcome)).toThrow(
      expect.objectContaining({ body: outcome }),
    );
  });

  it("throws when output is not an array or error is present and not an array", () => {
    expect(() => parseManifest('{"output":{}}')).toThrow();
    expect(() => parseManifest('{"output":[null]}')).toThrow();
    expect(() => parseManifest('{"output":[{"type":"Group"}]}')).toThrow();
    expect(() => parseManifest('{"output":[],"error":[{"url":3}]}')).toThrow();
    expect(() => parseManifest('{"output":[],"error":{}}')).toThrow();
  });
});

describe("startAsyncJob", () => {
  const url = `${window.location.origin}/fhir/Group/$provider-member-match`;
  const body: Parameters = { resourceType: "Parameters" };
  const fetchMock = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts the body async and returns the job for the Content-Location", async () => {
    fetchMock.mockResolvedValue(
      new Response(null, {
        status: 202,
        headers: { "Content-Location": "http://localhost:8080/status/9" },
      }),
    );

    const job = await startAsyncJob(url, body, "provider-member-match");

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    const headers = init.headers as Headers;
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify(body));
    expect(headers.get("Accept")).toBe("application/fhir+json");
    expect(headers.get("Content-Type")).toBe("application/fhir+json");
    expect(headers.get("Prefer")).toBe("respond-async");
    expect(job).toMatchObject({
      kind: "provider-member-match",
      statusUrl: "http://localhost:8080/status/9",
      requestUrl: url,
    });
    expect(job.id).toBeTruthy();
    expect(Number.isNaN(Date.parse(job.startedAt ?? ""))).toBe(false);
  });

  it("rejects a 200 with a body, with the status and the body text", async () => {
    const text = '{"resourceType":"Parameters"}';
    fetchMock.mockResolvedValue(new Response(text, { status: 200 }));

    await expect(
      startAsyncJob(url, body, "provider-member-match"),
    ).rejects.toMatchObject({ status: 200, body: text });
  });

  it("rejects a 400 with the body text of the answer", async () => {
    const html = "<html><body>Bad Request</body></html>";
    fetchMock.mockResolvedValue(
      new Response(html, {
        status: 400,
        headers: { "Content-Type": "text/html" },
      }),
    );

    await expect(
      startAsyncJob(url, body, "provider-member-match"),
    ).rejects.toMatchObject({ status: 400, body: html });
  });

  it("rejects a 202 with no Content-Location", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 202 }));

    await expect(
      startAsyncJob(url, body, "provider-member-match"),
    ).rejects.toMatchObject({ status: 202, body: "" });
  });
});

describe("job store", () => {
  const server = "http://localhost:8080/fhir";
  const job = (id: string): StoredJob => ({
    id,
    kind: "davinci-data-export",
    statusUrl: `http://localhost:8080/status/${id}`,
    requestUrl: `${server}/Group/1/$davinci-data-export`,
    startedAt: "2026-12-15T10:00:00.000Z",
  });

  beforeEach(() => {
    sessionStorage.clear();
  });

  it("keeps the jobs for each server in sessionStorage", () => {
    saveJob(server, "", job("a"));
    saveJob(server, "", job("b"));
    saveJob("http://other.example/fhir", "", job("c"));

    expect(listJobs(server, "").map((j) => j.id)).toEqual(["a", "b"]);
    expect(
      Object.keys(JSON.parse(sessionStorage.getItem("fhir-async-jobs") ?? "")),
    ).toHaveLength(2);

    removeJob(server, "a");
    expect(listJobs(server, "").map((j) => j.id)).toEqual(["b"]);
    expect(listJobs("http://other.example/fhir", "")).toHaveLength(1);
  });

  it("lists a job only for its requester, and a write of another keeps it", () => {
    saveJob(server, "org-a", job("a"));
    expect(listJobs(server, "org-b")).toEqual([]);

    saveJob(server, "org-b", job("b"));
    removeJob(server, "b");

    expect(listJobs(server, "org-a").map((j) => j.id)).toEqual(["a"]);
    expect(listJobs(server, "")).toEqual([]);
  });

  it("lists a stored job with no requester for the empty requester only", () => {
    sessionStorage.setItem(
      "fhir-async-jobs",
      JSON.stringify({ [server]: [job("a")] }),
    );
    expect(listJobs(server, "").map((j) => j.id)).toEqual(["a"]);
    expect(listJobs(server, "org-a")).toEqual([]);
  });

  it("reads a corrupt store as empty", () => {
    sessionStorage.setItem("fhir-async-jobs", "not json");
    expect(listJobs(server, "")).toEqual([]);
    sessionStorage.setItem("fhir-async-jobs", JSON.stringify([job("a")]));
    expect(listJobs(server, "")).toEqual([]);
  });

  it("drops a stored item with no string id or statusUrl", () => {
    sessionStorage.setItem(
      "fhir-async-jobs",
      JSON.stringify({
        [server]: [job("a"), { id: "b" }, { statusUrl: "x" }, null, "c"],
      }),
    );
    expect(listJobs(server, "").map((j) => j.id)).toEqual(["a"]);
  });
});
