import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  displayUrl,
  formatLogTime,
  type RequestLogEntry,
  requestLog,
  summarizeBody,
  toCurl,
} from "./request-log";

function logEntry(overrides: Partial<RequestLogEntry> = {}): RequestLogEntry {
  return {
    id: "1",
    timestamp: 0,
    method: "GET",
    url: "http://localhost:8080/fhir/Patient",
    viaProxy: false,
    status: 200,
    duration: 5,
    requestHeaders: [],
    requestBody: null,
    responseHeaders: [],
    responseBody: null,
    error: false,
    ...overrides,
  };
}

describe("requestLog", () => {
  beforeEach(() => {
    requestLog.clear();
  });

  it("keeps the newest entry first and at most 500 entries", () => {
    for (let i = 0; i <= 500; i++) {
      requestLog.add(logEntry({ id: String(i) }));
    }
    const entries = requestLog.getSnapshot();
    expect(entries).toHaveLength(500);
    expect(entries[0].id).toBe("500");
    expect(entries[499].id).toBe("1");
  });

  it("clears the entries", () => {
    requestLog.add(logEntry());
    requestLog.clear();
    expect(requestLog.getSnapshot()).toEqual([]);
  });

  it("calls a listener on each change until it unsubscribes", () => {
    const listener = vi.fn();
    const unsubscribe = requestLog.subscribe(listener);
    requestLog.add(logEntry());
    requestLog.clear();
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    requestLog.add(logEntry());
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("keeps the snapshot reference until a change", () => {
    const empty = requestLog.getSnapshot();
    requestLog.clear();
    expect(requestLog.getSnapshot()).toBe(empty);

    requestLog.add(logEntry());
    const snapshot = requestLog.getSnapshot();
    expect(snapshot).not.toBe(empty);
    expect(requestLog.getSnapshot()).toBe(snapshot);
  });
});

describe("summarizeBody", () => {
  it("summarizes a Bundle", () => {
    const entry = Array.from({ length: 20 }, () => ({}));
    expect(
      summarizeBody({
        resourceType: "Bundle",
        type: "searchset",
        total: 23,
        entry,
      }),
    ).toBe("searchset · total 23 · 20 entries");
    expect(
      summarizeBody({ resourceType: "Bundle", type: "searchset", entry: [{}] }),
    ).toBe("searchset · 1 entry");
    expect(
      summarizeBody({ resourceType: "Bundle", type: "searchset", total: 0 }),
    ).toBe("searchset · total 0 · 0 entries");
  });

  it("summarizes the first issue of an OperationOutcome", () => {
    const issue = { severity: "error", code: "forbidden" };
    expect(
      summarizeBody({
        resourceType: "OperationOutcome",
        issue: [{ ...issue, diagnostics: "Access denied" }, issue],
      }),
    ).toBe("error forbidden · Access denied");
    expect(
      summarizeBody({
        resourceType: "OperationOutcome",
        issue: [{ ...issue, details: { text: "No access" } }],
      }),
    ).toBe("error forbidden · No access");
    expect(
      summarizeBody({ resourceType: "OperationOutcome", issue: [issue] }),
    ).toBe("error forbidden");
  });

  it("gives Type/id for another resource, and Type with no id", () => {
    expect(summarizeBody({ resourceType: "Patient", id: "p1" })).toBe(
      "Patient/p1",
    );
    expect(summarizeBody({ resourceType: "Parameters" })).toBe("Parameters");
  });

  it("gives the first 120 characters of a string, trimmed", () => {
    expect(summarizeBody("  Forbidden \n")).toBe("Forbidden");
    expect(summarizeBody("x".repeat(200))).toBe("x".repeat(120));
  });

  it("gives an empty text for anything else", () => {
    for (const body of [null, 42, { name: "TypeError" }, [1]]) {
      expect(summarizeBody(body)).toBe("");
    }
  });
});

describe("displayUrl", () => {
  const server = "http://localhost:8080/fhir";

  it("shows the decoded part after the server URL", () => {
    expect(displayUrl(`${server}/Patient?name=x%20y`, server)).toBe(
      "Patient?name=x y",
    );
    expect(
      displayUrl(
        `${server}/Observation?code=http%3A%2F%2Floinc.org%7C1`,
        server,
      ),
    ).toBe("Observation?code=http://loinc.org|1");
    expect(displayUrl(`${server}?_getpages=abc`, server)).toBe(
      "?_getpages=abc",
    );
    expect(displayUrl(server, server)).toBe("/");
    expect(displayUrl(`${server}/metadata`, `${server}/`)).toBe("metadata");
  });

  it("matches a relative server URL and an absolute page link", () => {
    const { origin } = window.location;
    expect(displayUrl("/fhir/Patient", "/fhir")).toBe("Patient");
    expect(displayUrl(`${origin}/fhir?_getpages=abc`, "/fhir")).toBe(
      "?_getpages=abc",
    );
  });

  it("shows the whole URL for another host or a sibling path", () => {
    const pageLink = "https://other.example/fhir?_getpages=a%20b";
    expect(displayUrl(pageLink, server)).toBe(
      "https://other.example/fhir?_getpages=a b",
    );
    expect(displayUrl(`${server}-other/metadata`, server)).toBe(
      `${server}-other/metadata`,
    );
  });

  it("keeps the raw text when decoding fails", () => {
    expect(displayUrl(`${server}/Patient?name=%E0%A4%A`, server)).toBe(
      "Patient?name=%E0%A4%A",
    );
  });
});

describe("toCurl", () => {
  it("makes the URL absolute and drops the marker header of the app", () => {
    const curl = toCurl(
      logEntry({
        url: "/fhir/Patient",
        requestHeaders: [
          ["accept", "application/fhir+json"],
          ["x-app-request", "1"],
        ],
      }),
    );
    expect(curl).toBe(
      `curl -X GET '${window.location.origin}/fhir/Patient' -H 'accept: application/fhir+json'`,
    );
  });

  it("quotes a quote inside a header or the body", () => {
    const curl = toCurl(
      logEntry({
        method: "POST",
        requestHeaders: [["x-note", "it's"]],
        requestBody: { text: "it's" },
      }),
    );
    expect(curl).toBe(
      `curl -X POST 'http://localhost:8080/fhir/Patient' -H 'x-note: it'\\''s' --data '{"text":"it'\\''s"}'`,
    );
  });

  it("sends a string body as it is", () => {
    expect(toCurl(logEntry({ requestBody: "a=1" }))).toMatch(/--data 'a=1'$/);
  });
});

describe("formatLogTime", () => {
  it("gives the local time with milliseconds", () => {
    expect(formatLogTime(new Date(2026, 0, 2, 3, 4, 5, 6).getTime())).toBe(
      "03:04:05.006",
    );
  });
});
