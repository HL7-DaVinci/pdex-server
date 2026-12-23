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

  it.each([
    [{ url: `${window.location.origin}/fhir/A?a=1` }, "GET /fhir/A?a=1 failed"],
    [
      { url: "https://other.example/fhir/A", method: "POST", status: 500 },
      "POST https://other.example/fhir/A failed (500)",
    ],
    [{}, "Request failed"],
  ])("gives the error %o the title %s", (fields, title) => {
    reportRequestError(fhirError("x", fields));
    expect(toastError.mock.calls[0][0]).toBe(title);
  });

  it("shows nothing for 401", () => {
    reportRequestError(
      fhirError("x", { status: 401, url: "/fhir/Patient", method: "GET" }),
    );
    expect(toastError).not.toHaveBeenCalled();
  });
});

describe("createAppQueryClient", () => {
  beforeEach(() => toastError.mockReset());

  function wrapper(client: ReturnType<typeof createAppQueryClient>) {
    return ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children);
  }

  it("gives the meta of the query to the report", async () => {
    const client = createAppQueryClient();
    const failing = (key: string, meta?: { handledErrors: "all" }) =>
      useQuery({
        queryKey: [key],
        retry: false,
        meta,
        queryFn: () =>
          Promise.reject(
            fhirError("x", {
              status: 404,
              url: `/fhir/${key}`,
              method: "GET",
            }),
          ),
      });
    const { result } = renderHook(
      () => [failing("a", { handledErrors: "all" }), failing("b")],
      { wrapper: wrapper(client) },
    );
    await waitFor(() =>
      expect(result.current.every((q) => q.isError)).toBe(true),
    );
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0][0]).toBe("GET /fhir/b failed (404)");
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
