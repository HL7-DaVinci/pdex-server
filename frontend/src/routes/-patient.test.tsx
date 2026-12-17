import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Route } from "./patient";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ options }),
  getRouteApi: () => ({}),
  Navigate: ({ to }: { to: string }) => <p>{`Navigate to ${to}`}</p>,
  Outlet: () => null,
  retainSearchParams: () => undefined,
  useNavigate: () => vi.fn(),
}));

// The server list of the app is read when fhir-config loads, so proxy mode
// must be on before the imports run
const { otherServer } = vi.hoisted(() => {
  const otherServer = "https://other.example.org/fhir";
  window.APP_CONFIG = {
    proxy: { passthrough: false },
    login: {},
    fhirServers: [{ name: "Other", url: otherServer }],
  };
  return { otherServer };
});

describe("member route", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ offered: false, signedIn: false })),
      ),
    );
  });

  it("goes to the start page when the selected server has no member", async () => {
    sessionStorage.setItem(
      "fhir-open-scenario",
      JSON.stringify({
        [`${window.location.origin}/fhir`]: {
          scenario: "patient",
          memberId: "member-1",
        },
      }),
    );
    localStorage.setItem("fhir-proxy-server-url", otherServer);
    const MemberLayout = Route.options.component as ComponentType;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemberLayout />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Navigate to /")).toBeInTheDocument();
  });

  it("goes to the start page with a provider scenario", async () => {
    sessionStorage.setItem(
      "fhir-open-scenario",
      JSON.stringify({
        [`${window.location.origin}/fhir`]: { scenario: "provider" },
      }),
    );
    const MemberLayout = Route.options.component as ComponentType;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemberLayout />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Navigate to /")).toBeInTheDocument();
  });
});
