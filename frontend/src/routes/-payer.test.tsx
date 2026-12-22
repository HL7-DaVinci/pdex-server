import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Route } from "./payer";
import { Route as ProviderRoute } from "./provider";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ options }),
  Navigate: ({ to }: { to: string }) => <p>{`Navigate to ${to}`}</p>,
  Outlet: () => <p>Page</p>,
}));

// Sign-in is offered only when the app runs with its proxy and a login
vi.hoisted(() => {
  window.APP_CONFIG = { proxy: { passthrough: false }, login: {} };
});

let status: object;

function storeScenario(serverUrl: string, value: object) {
  sessionStorage.setItem(
    "fhir-open-scenario",
    JSON.stringify({ [serverUrl]: value }),
  );
}

function storedScenarios() {
  return JSON.parse(sessionStorage.getItem("fhir-open-scenario") ?? "{}");
}

function renderLayout(route: { options: object } = Route) {
  const Layout = (route.options as { component: ComponentType }).component;
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <Layout />
    </QueryClientProvider>,
  );
}

const server = `${window.location.origin}/fhir`;
const b2b = { offered: true, signedIn: true, grant: "client_credentials" };

describe("payer route", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    status = { offered: false, signedIn: false };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(status))),
    );
  });

  it("takes the payer scenario for a tab with none", async () => {
    renderLayout();

    expect(await screen.findByText("Page")).toBeInTheDocument();
    expect(storedScenarios()).toEqual({ [server]: { scenario: "payer" } });
  });

  it("goes to the start page with a provider scenario", async () => {
    storeScenario(server, { scenario: "provider" });
    renderLayout();

    expect(await screen.findByText("Navigate to /")).toBeInTheDocument();
  });

  it("opens for a payer session, and the provider pages do not", async () => {
    status = { ...b2b, scenario: "payer" };
    const payer = renderLayout();
    expect(await screen.findByText("Page")).toBeInTheDocument();
    payer.unmount();

    renderLayout(ProviderRoute);
    expect(await screen.findByText("Navigate to /")).toBeInTheDocument();
  });

  it.each(["provider", undefined])(
    "does not open for a B2B session of scenario %s, and the provider pages do",
    async (scenario) => {
      status = { ...b2b, scenario };
      const payer = renderLayout();
      expect(await screen.findByText("Navigate to /")).toBeInTheDocument();
      payer.unmount();

      renderLayout(ProviderRoute);
      expect(await screen.findByText("Page")).toBeInTheDocument();
    },
  );
});
