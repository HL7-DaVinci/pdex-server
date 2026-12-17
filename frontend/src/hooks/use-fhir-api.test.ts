import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestLog } from "@/lib/request-log";
import {
  type FhirError,
  fhirFetch,
  fhirRequest,
  fhirRequestHeaders,
  retryOnceUnlessClientError,
  useCapabilityStatement,
  useServerStatus,
} from "./use-fhir-api";

function fhirError(status?: number): FhirError {
  return Object.assign(new Error("failed"), { status });
}

describe("retryOnceUnlessClientError", () => {
  it("retries a server error or a network failure once", () => {
    for (const error of [fhirError(500), fhirError(503), fhirError()]) {
      expect(retryOnceUnlessClientError(0, error)).toBe(true);
      expect(retryOnceUnlessClientError(1, error)).toBe(false);
    }
  });

  it("does not retry a client error", () => {
    for (const status of [400, 401, 403, 404, 410]) {
      expect(retryOnceUnlessClientError(0, fhirError(status))).toBe(false);
    }
  });

  it("retries a timeout or a rate limit once", () => {
    for (const status of [408, 429]) {
      expect(retryOnceUnlessClientError(0, fhirError(status))).toBe(true);
      expect(retryOnceUnlessClientError(1, fhirError(status))).toBe(false);
    }
  });
});

describe("fhirRequestHeaders", () => {
  const server = "http://localhost:8080/fhir";

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("fhir-server-url", server);
    localStorage.setItem(
      "fhir-server-headers",
      JSON.stringify({ [server]: [{ name: "X-Api-Key", value: "k" }] }),
    );
  });

  it("sends the stored headers to the active server, page links included", () => {
    for (const url of [
      server,
      `${server}/metadata`,
      `${server}?_getpages=abc&_getpagesoffset=50`,
      `${server}/Patient?_count=10`,
    ]) {
      const headers = fhirRequestHeaders(url);
      expect(headers.get("X-Api-Key")).toBe("k");
      expect(headers.get("Accept")).toBe("application/fhir+json");
    }
  });

  it("does not send them to another host or a sibling path", () => {
    for (const url of [
      "http://other.example/fhir/metadata",
      `${server}-other/metadata`,
    ]) {
      expect(fhirRequestHeaders(url).get("X-Api-Key")).toBeNull();
    }
  });

  it("matches a server url stored with a trailing slash", () => {
    localStorage.setItem("fhir-server-url", `${server}/`);
    localStorage.setItem(
      "fhir-server-headers",
      JSON.stringify({ [`${server}/`]: [{ name: "X-Api-Key", value: "k" }] }),
    );
    expect(fhirRequestHeaders(`${server}/metadata`).get("X-Api-Key")).toBe("k");
  });

  it("sends them to an absolute page link when the server url is a path", () => {
    localStorage.setItem("fhir-server-url", "/fhir");
    localStorage.setItem(
      "fhir-server-headers",
      JSON.stringify({ "/fhir": [{ name: "X-Api-Key", value: "k" }] }),
    );
    const { origin } = window.location;
    for (const url of ["/fhir/Patient", `${origin}/fhir?_getpages=abc`]) {
      expect(fhirRequestHeaders(url).get("X-Api-Key")).toBe("k");
    }
    expect(
      fhirRequestHeaders(`${origin}/fhir-other/metadata`).get("X-Api-Key"),
    ).toBeNull();
  });

  it("sends no X-App-Request to another origin in thin mode", () => {
    expect(fhirRequestHeaders(`${server}/metadata`).has("X-App-Request")).toBe(
      false,
    );
  });
});

describe("metadata query", () => {
  it("serves the status and the capability statement from one request", async () => {
    const capability = {
      resourceType: "CapabilityStatement",
      fhirVersion: "4.0.1",
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify(capability), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    const server = "http://localhost:8080/fhir";

    const { result } = renderHook(
      () => ({
        status: useServerStatus(server),
        capability: useCapabilityStatement(server),
      }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.status.isConnected).toBe(true));
    expect(result.current.capability.data).toEqual(capability);
    expect(result.current.status.latency).toBeGreaterThanOrEqual(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryCache().getAll()[0].meta).toEqual({
      handledErrors: "all",
    });
    vi.unstubAllGlobals();
  });
});

describe("fhirFetch init", () => {
  const url = "http://localhost:8080/fhir/Consent";
  const fetchMock = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("adds a header of init and keeps Accept", async () => {
    await fhirFetch(url, { headers: { "Cache-Control": "no-cache" } });

    const [[, init]] = fetchMock.mock.calls;
    expect(init.headers.get("Cache-Control")).toBe("no-cache");
    expect(init.headers.get("Accept")).toBe("application/fhir+json");
  });

  it("sends the method and the body of init", async () => {
    await fhirFetch(url, { method: "POST", body: "{}" });

    const [[, init]] = fetchMock.mock.calls;
    expect(init.method).toBe("POST");
    expect(init.body).toBe("{}");
  });

  it("sends the same request as before with no init", async () => {
    await fhirFetch(url);

    const [[requestUrl, init]] = fetchMock.mock.calls;
    expect(requestUrl).toBe(url);
    expect(Object.keys(init)).toEqual(["headers"]);
    expect(init.headers.get("Accept")).toBe("application/fhir+json");
  });
});

describe("fhirFetch error fields", () => {
  const url = "http://localhost:8080/fhir/Consent/1";
  const fetchMock = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sets url, method GET and status on a failed request", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 404 }));
    await expect(fhirFetch(url)).rejects.toMatchObject({
      status: 404,
      url,
      method: "GET",
    });
  });

  it("sets the method of init", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 403 }));
    await expect(fhirFetch(url, { method: "PUT" })).rejects.toMatchObject({
      status: 403,
      url,
      method: "PUT",
    });
  });

  it("keeps the Retry-After header of an error answer", async () => {
    fetchMock.mockResolvedValue(
      new Response("{}", { status: 429, headers: { "Retry-After": "120" } }),
    );
    await expect(fhirFetch(url)).rejects.toMatchObject({ retryAfter: "120" });
  });

  it("has no retryAfter for an error answer without the header", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 429 }));
    const error = (await fhirFetch(url).catch((e) => e)) as FhirError;
    expect(error.retryAfter).toBeUndefined();
  });

  it("sets url and method, and no status, on a lost connection", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const error = (await fhirFetch(url, { method: "POST" }).catch(
      (e) => e,
    )) as FhirError;
    expect(error).toBeInstanceOf(TypeError);
    expect(error).toMatchObject({ url, method: "POST" });
    expect(error.status).toBeUndefined();
  });
});

describe("fhirFetch request log", () => {
  const url = "http://localhost:8080/fhir/Consent/1";
  const fetchMock = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    requestLog.clear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("logs a GET with the status, the parsed body and the headers", async () => {
    const consent = { resourceType: "Consent", id: "1" };
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify(consent), {
        headers: { "Content-Type": "application/fhir+json" },
      }),
    );

    await expect(fhirFetch(url)).resolves.toEqual(consent);

    const entries = requestLog.getSnapshot();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      method: "GET",
      url,
      viaProxy: false,
      status: 200,
      requestBody: null,
      responseBody: consent,
      error: false,
    });
    expect(entries[0].duration).toBeGreaterThanOrEqual(0);
    expect(entries[0].requestHeaders).toContainEqual([
      "accept",
      "application/fhir+json",
    ]);
    expect(entries[0].responseHeaders).toContainEqual([
      "content-type",
      "application/fhir+json",
    ]);
  });

  it("logs the method and the parsed body of a POST", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 201 }));
    const consent = { resourceType: "Consent", status: "active" };

    await fhirFetch(url, { method: "POST", body: JSON.stringify(consent) });

    expect(requestLog.getSnapshot()[0]).toMatchObject({
      method: "POST",
      status: 201,
      requestBody: consent,
      responseBody: {},
    });
  });

  it("logs a 403 as an error and throws the same FhirError", async () => {
    const outcome = {
      resourceType: "OperationOutcome",
      issue: [
        { severity: "error", code: "forbidden", diagnostics: "Access denied" },
      ],
    };
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify(outcome), { status: 403 }),
    );

    await expect(fhirFetch(url)).rejects.toMatchObject({
      status: 403,
      url,
      method: "GET",
      message: "Access denied",
      operationOutcome: outcome,
    });
    expect(requestLog.getSnapshot()[0]).toMatchObject({
      status: 403,
      responseBody: outcome,
      error: true,
    });
  });

  it("logs a lost connection with no status", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(fhirFetch(url)).rejects.toBeInstanceOf(TypeError);

    expect(requestLog.getSnapshot()[0]).toMatchObject({
      url,
      status: null,
      responseHeaders: [],
      responseBody: { name: "TypeError", message: "Failed to fetch" },
      error: true,
    });
  });

  it("keeps the text of a text/plain answer", async () => {
    fetchMock.mockResolvedValue(
      new Response("Forbidden", {
        status: 403,
        headers: { "Content-Type": "text/plain" },
      }),
    );

    await expect(fhirFetch(url)).rejects.toMatchObject({
      message: expect.stringMatching(/^FHIR request failed: 403/),
    });
    expect(requestLog.getSnapshot()[0].responseBody).toBe("Forbidden");
  });

  it("throws the same FhirError for a response with a body already read", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 404 }));

    for (let i = 0; i < 2; i++) {
      await expect(fhirFetch(url)).rejects.toMatchObject({ status: 404, url });
    }
    expect(requestLog.getSnapshot()[0].responseBody).toBeNull();
  });
});

describe("fhirFetch in proxy mode", () => {
  const payer = "https://payer.example.org/fhir";
  const thisServer = `${window.location.origin}/fhir`;
  const fetchMock = vi.fn();

  // FHIR_SERVERS is computed when the module loads, so the config needs a fresh module
  async function loadApi() {
    window.APP_CONFIG = {
      fhirServers: [{ name: "Payer", url: payer }],
      proxy: { passthrough: false },
    };
    vi.resetModules();
    return import("./use-fhir-api");
  }

  function storeActiveServer(url: string) {
    localStorage.setItem("fhir-proxy-server-url", url);
    localStorage.setItem(
      "fhir-server-headers",
      JSON.stringify({ [url]: [{ name: "X-Api-Key", value: "k" }] }),
    );
  }

  beforeEach(() => {
    localStorage.clear();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    delete window.APP_CONFIG;
    vi.unstubAllGlobals();
  });

  it("requests the proxy URL and attaches headers by destination", async () => {
    storeActiveServer(payer);
    const { fhirFetch } = await loadApi();
    const url = `${payer}/Patient?name=x y`;

    await fhirFetch(url);
    await fhirFetch("https://other.example/fhir/metadata");

    const [[requestUrl, init], [, otherInit]] = fetchMock.mock.calls;
    expect(requestUrl).toBe(`/proxy?url=${encodeURIComponent(url)}`);
    expect(init.headers.get("X-Api-Key")).toBe("k");
    expect(otherInit.headers.get("X-Api-Key")).toBeNull();
  });

  it("logs the URL given to fhirFetch, not the proxy URL", async () => {
    const { fhirFetch } = await loadApi();
    // The fresh module of the API uses a fresh request log
    const { requestLog } = await import("@/lib/request-log");
    const url = `${payer}/Patient`;

    await fhirFetch(url);

    expect(requestLog.getSnapshot()[0]).toMatchObject({ url, viaProxy: true });
  });

  it("sends X-App-Request to the page origin, through the proxy too", async () => {
    const { fhirFetch } = await loadApi();

    await fhirFetch(`${thisServer}/Patient`);
    await fhirFetch(`${payer}/Patient`);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init.headers.get("X-App-Request")).toBe("1");
    }
  });

  it("attaches stored headers to a paging link of This server", async () => {
    storeActiveServer(thisServer);
    const { fhirFetch } = await loadApi();
    const pageLink = `${thisServer}?_getpages=abc&_getpagesoffset=50`;

    await fhirFetch(pageLink);

    const [[requestUrl, init]] = fetchMock.mock.calls;
    expect(requestUrl).toBe(pageLink);
    expect(init.headers.get("X-Api-Key")).toBe("k");
  });

  it("uses a plain-text error body as the message", async () => {
    const { fhirFetch } = await loadApi();
    for (const contentType of ["text/plain", "text/plain;charset=UTF-8"]) {
      fetchMock.mockResolvedValueOnce(
        new Response("Destination is not a listed server", {
          status: 403,
          headers: { "Content-Type": contentType },
        }),
      );
      await expect(
        fhirFetch("https://other.example/fhir/metadata"),
      ).rejects.toMatchObject({
        status: 403,
        message: "Destination is not a listed server",
      });
    }
  });

  it("keeps the status message for a response that does not come from the proxy", async () => {
    const { fhirFetch } = await loadApi();
    fetchMock.mockResolvedValueOnce(
      new Response("Forbidden", {
        status: 403,
        headers: { "Content-Type": "text/plain" },
      }),
    );
    await expect(fhirFetch(`${thisServer}/metadata`)).rejects.toMatchObject({
      status: 403,
      message: expect.stringMatching(/^FHIR request failed: 403/),
    });
  });
});

describe("fhirRequest", () => {
  const url = "http://localhost:8080/fhir/$davinci-data-export";
  const fetchMock = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    requestLog.clear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns status, headers and text for a 202 with an empty body, and logs it", async () => {
    fetchMock.mockResolvedValue(
      new Response(null, {
        status: 202,
        headers: { "Content-Location": "http://localhost:8080/status/1" },
      }),
    );

    const result = await fhirRequest(url, { method: "POST", body: "{}" });

    expect(result.status).toBe(202);
    expect(result.headers.get("Content-Location")).toBe(
      "http://localhost:8080/status/1",
    );
    expect(result.text).toBe("");
    const entries = requestLog.getSnapshot();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      method: "POST",
      url,
      status: 202,
      responseBody: null,
      error: false,
    });
  });

  it("does not throw on a DELETE with an empty answer body", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 202 }));

    const result = await fhirRequest(url, { method: "DELETE" });

    expect(result).toMatchObject({ status: 202, text: "" });
    expect(requestLog.getSnapshot()[0]).toMatchObject({
      method: "DELETE",
      status: 202,
    });
  });

  it("returns an ndjson body as text and logs it as text", async () => {
    const ndjson =
      '{"resourceType":"Patient","id":"1"}\n{"resourceType":"Patient","id":"2"}\n';
    fetchMock.mockResolvedValue(new Response(ndjson, { status: 200 }));

    const result = await fhirRequest(url);

    expect(result.text).toBe(ndjson);
    expect(requestLog.getSnapshot()[0].responseBody).toBe(ndjson);
  });

  it("throws a FhirError for an answer that is not ok", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 500 }));

    await expect(fhirRequest(url)).rejects.toMatchObject({
      status: 500,
      url,
      method: "GET",
    });
    expect(requestLog.getSnapshot()).toHaveLength(1);
  });
});
