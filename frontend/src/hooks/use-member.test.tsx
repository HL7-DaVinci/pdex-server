import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMemberId, useProviderScenario } from "./use-member";

// Sign-in is offered only when the app runs with its proxy and a login
vi.hoisted(() => {
  window.APP_CONFIG = { proxy: { passthrough: false }, login: {} };
});

let status: object;
const openChoice = JSON.stringify({
  [`${window.location.origin}/fhir`]: { scenario: "patient", memberId: "pa-1" },
});

function renderMemberId() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return renderHook(() => useMemberId(), { wrapper });
}

describe("useMemberId", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(status))),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is loading until the first status arrives", async () => {
    status = { offered: true, signedIn: true, patient: "1" };
    const { result } = renderMemberId();

    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
  });

  it("gives the patient of a signed-in member", async () => {
    status = { offered: true, signedIn: true, patient: "1" };
    const { result } = renderMemberId();

    await waitFor(() => expect(result.current.memberId).toBe("1"));
  });

  it("gives undefined when the token names no patient", async () => {
    status = { offered: true, signedIn: true };
    const { result } = renderMemberId();

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.memberId).toBeUndefined();
  });

  it("gives undefined when nobody is signed in", async () => {
    status = { offered: true, signedIn: false, patient: "1" };
    const { result } = renderMemberId();

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.memberId).toBeUndefined();
  });

  it("gives the member of the open scenario when nobody is signed in", async () => {
    sessionStorage.setItem("fhir-open-scenario", openChoice);
    status = { offered: true, signedIn: false };
    const { result } = renderMemberId();

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.memberId).toBe("pa-1");
  });

  it("gives undefined for a provider scenario", async () => {
    sessionStorage.setItem(
      "fhir-open-scenario",
      JSON.stringify({
        [`${window.location.origin}/fhir`]: { scenario: "provider" },
      }),
    );
    status = { offered: true, signedIn: false };
    const { result } = renderMemberId();

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.memberId).toBeUndefined();
  });

  it("gives the patient of the token over the open scenario when signed in", async () => {
    sessionStorage.setItem("fhir-open-scenario", openChoice);
    status = { offered: true, signedIn: true, patient: "1" };
    const { result } = renderMemberId();

    await waitFor(() => expect(result.current.memberId).toBe("1"));
  });

  it("is not loading, with no member, when no sign-in is possible", () => {
    delete window.APP_CONFIG;
    try {
      const { result } = renderMemberId();
      expect(result.current).toEqual({ memberId: undefined, isLoading: false });
    } finally {
      window.APP_CONFIG = { proxy: { passthrough: false }, login: {} };
    }
  });
});

function renderProvider() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return renderHook(() => useProviderScenario(), { wrapper });
}

describe("useProviderScenario", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(status))),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is the provider scenario for a B2B token", async () => {
    status = { offered: true, signedIn: true, grant: "client_credentials" };
    const { result } = renderProvider();

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current).toMatchObject({ provider: true, signedIn: true });
  });

  it("is not the provider scenario for a patient sign-in", async () => {
    status = {
      offered: true,
      signedIn: true,
      grant: "authorization_code",
      patient: "1",
    };
    sessionStorage.setItem(
      "fhir-open-scenario",
      JSON.stringify({
        [`${window.location.origin}/fhir`]: { scenario: "provider" },
      }),
    );
    const { result } = renderProvider();

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.provider).toBe(false);
  });

  it("is the provider scenario of an open server as before", async () => {
    status = { offered: true, signedIn: false };
    sessionStorage.setItem(
      "fhir-open-scenario",
      JSON.stringify({
        [`${window.location.origin}/fhir`]: { scenario: "provider" },
      }),
    );
    const { result } = renderProvider();

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.provider).toBe(true);
  });
});
