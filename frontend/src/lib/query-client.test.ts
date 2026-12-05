import {
  QueryClientProvider,
  useMutation,
  useQuery,
} from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FhirError } from "@/hooks/use-fhir-api";
import { createAppQueryClient, reportRequestError } from "./query-client";
import { getPeople, saveClient } from "./sign-in";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

function fhirError(
  message: string,
  fields: Partial<FhirError> = {},
): FhirError {
  return Object.assign(new Error(message), fields);
}

describe("reportRequestError", () => {
  beforeEach(() => toastError.mockReset());

  it("shows a toast with the method, the url and the status as title, and the message as description", () => {
    reportRequestError(
      fhirError("Forbidden by scope", {
        status: 403,
        url: "/fhir/Patient?name=a",
        method: "GET",
      }),
    );
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith(
      "GET /fhir/Patient?name=a failed (403)",
      {
        description: "Forbidden by scope",
        id: "GET /fhir/Patient?name=a failed (403)",
        duration: 10000,
      },
    );
  });

  it("shows a url on the origin of the page as path and query only, and another origin in full", () => {
    reportRequestError(
      fhirError("x", {
        status: 500,
        method: "POST",
        url: `${window.location.origin}/fhir/Consent?a=1`,
      }),
    );
    expect(toastError.mock.calls[0][0]).toBe(
      "POST /fhir/Consent?a=1 failed (500)",
    );
    reportRequestError(
      fhirError("x", {
        status: 500,
        method: "GET",
        url: "https://other.example/fhir/Patient",
      }),
    );
    expect(toastError.mock.calls[1][0]).toBe(
      "GET https://other.example/fhir/Patient failed (500)",
    );
  });

  it("leaves out the status when there is none, and uses a plain title with no url", () => {
    reportRequestError(
      fhirError("Failed to fetch", { url: "/fhir/Patient", method: "GET" }),
    );
    expect(toastError.mock.calls[0][0]).toBe("GET /fhir/Patient failed");
    reportRequestError(new Error("boom") as FhirError);
    expect(toastError.mock.calls[1][0]).toBe("Request failed");
  });

  it("shows nothing for 401", () => {
    reportRequestError(
      fhirError("x", { status: 401, url: "/fhir/Patient", method: "GET" }),
    );
    expect(toastError).not.toHaveBeenCalled();
  });

  it("shows nothing for handledErrors all, and nothing for a listed status only", () => {
    const e = (status: number) =>
      fhirError("x", { status, url: "/fhir/Patient", method: "GET" });
    reportRequestError(e(500), { handledErrors: "all" });
    reportRequestError(e(403), { handledErrors: [403] });
    expect(toastError).not.toHaveBeenCalled();
    reportRequestError(e(404), { handledErrors: [403] });
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it("uses the same toast id for two equal failures", () => {
    const e = () =>
      fhirError("x", { status: 500, url: "/fhir/Patient", method: "GET" });
    reportRequestError(e());
    reportRequestError(e());
    expect(toastError.mock.calls[0][1].id).toBe(toastError.mock.calls[1][1].id);
  });
});

describe("createAppQueryClient", () => {
  beforeEach(() => toastError.mockReset());

  function wrapper(client: ReturnType<typeof createAppQueryClient>) {
    return ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children);
  }

  it("shows one toast for a failed query", async () => {
    const client = createAppQueryClient();
    const { result } = renderHook(
      () =>
        useQuery({
          queryKey: ["a"],
          retry: false,
          queryFn: () =>
            Promise.reject(
              fhirError("nope", {
                status: 404,
                url: "/fhir/X/1",
                method: "GET",
              }),
            ),
        }),
      { wrapper: wrapper(client) },
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0][0]).toBe("GET /fhir/X/1 failed (404)");
    expect(toastError.mock.calls[0][1].description).toBe("nope");
  });

  it("gives the meta of the query to the report", async () => {
    const client = createAppQueryClient();
    const failing = (key: string, status: number) =>
      useQuery({
        queryKey: [key],
        retry: false,
        meta: { handledErrors: [403] },
        queryFn: () =>
          Promise.reject(
            fhirError("x", { status, url: `/fhir/${key}`, method: "GET" }),
          ),
      });
    const { result } = renderHook(
      () => [failing("a", 403), failing("b", 404)],
      { wrapper: wrapper(client) },
    );
    await waitFor(() =>
      expect(result.current.every((q) => q.isError)).toBe(true),
    );
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0][0]).toBe("GET /fhir/b failed (404)");
  });

  it("shows nothing for a 401 query", async () => {
    const client = createAppQueryClient();
    const { result } = renderHook(
      () =>
        useQuery({
          queryKey: ["a"],
          retry: false,
          queryFn: () =>
            Promise.reject(
              fhirError("x", { status: 401, url: "/fhir/X", method: "GET" }),
            ),
        }),
      { wrapper: wrapper(client) },
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("shows one toast for a failed mutation, and none when its meta says handled", async () => {
    const client = createAppQueryClient();
    const { result } = renderHook(
      () => ({
        shown: useMutation({
          mutationFn: () =>
            Promise.reject(
              fhirError("denied", {
                status: 403,
                url: "/fhir/Consent",
                method: "POST",
              }),
            ),
        }),
        handled: useMutation({
          meta: { handledErrors: "all" },
          mutationFn: () =>
            Promise.reject(
              fhirError("x", { status: 500, url: "/fhir/Y", method: "POST" }),
            ),
        }),
      }),
      { wrapper: wrapper(client) },
    );
    result.current.shown.mutate();
    result.current.handled.mutate();
    await waitFor(() => {
      expect(result.current.shown.isError).toBe(true);
      expect(result.current.handled.isError).toBe(true);
    });
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0][0]).toBe("POST /fhir/Consent failed (403)");
  });

  it("has the default options of the app", () => {
    const options = createAppQueryClient().getDefaultOptions().queries;
    expect(options?.staleTime).toBe(300000);
    expect(typeof options?.retry).toBe("function");
  });
});

describe("requests of the sign-in server", () => {
  beforeEach(() => toastError.mockReset());
  afterEach(() => vi.unstubAllGlobals());

  it("name the path and the method in the title", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("no people", { status: 500 })),
    );
    const get = await getPeople().catch((e) => e);
    reportRequestError(get);
    expect(toastError.mock.calls[0][0]).toBe("GET /auth/people failed (500)");
    expect(toastError.mock.calls[0][1].description).toBe("no people");

    const post = await saveClient({ clientId: "c" } as never).catch((e) => e);
    reportRequestError(post);
    expect(toastError.mock.calls[1][0]).toBe("POST /auth/client failed (500)");
  });
});
