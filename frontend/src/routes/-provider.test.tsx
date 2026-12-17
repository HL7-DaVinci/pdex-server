import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFhirServer } from "@/hooks/use-fhir-server";
import { useOpenScenario } from "@/hooks/use-open-scenario";
import { Route } from "./provider";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ options }),
  Navigate: ({ to }: { to: string }) => <p>{`Navigate to ${to}`}</p>,
  Outlet: () => <p>Page</p>,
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

function Controls() {
  const { setServerUrl } = useFhirServer();
  const { setOpenScenario } = useOpenScenario();
  return (
    <>
      <button type="button" onClick={() => setServerUrl(otherServer)}>
        Switch server
      </button>
      <button type="button" onClick={() => setOpenScenario(undefined)}>
        Leave
      </button>
    </>
  );
}

function renderLayout() {
  const ProviderLayout = Route.options.component as ComponentType;
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <Controls />
      <ProviderLayout />
    </QueryClientProvider>,
  );
}

describe("provider route", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    status = { offered: false, signedIn: false };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(status))),
    );
  });

  it("shows the pages with a provider scenario", async () => {
    storeScenario(`${window.location.origin}/fhir`, { scenario: "provider" });
    renderLayout();

    expect(await screen.findByText("Page")).toBeInTheDocument();
  });

  it("takes the provider scenario for a tab with none", async () => {
    renderLayout();

    expect(await screen.findByText("Page")).toBeInTheDocument();
    expect(storedScenarios()).toEqual({
      [`${window.location.origin}/fhir`]: { scenario: "provider" },
    });
  });

  it("goes to the start page with no scenario while signed in", async () => {
    status = { offered: true, signedIn: true, patient: "1" };
    renderLayout();

    expect(await screen.findByText("Navigate to /")).toBeInTheDocument();
    expect(storedScenarios()).toEqual({});
  });

  it("goes to the start page with a patient scenario", async () => {
    storeScenario(`${window.location.origin}/fhir`, {
      scenario: "patient",
      memberId: "pa-1",
    });
    renderLayout();

    expect(await screen.findByText("Navigate to /")).toBeInTheDocument();
    expect(storedScenarios()).toEqual({
      [`${window.location.origin}/fhir`]: {
        scenario: "patient",
        memberId: "pa-1",
      },
    });
  });

  it("goes to the start page when the server changes to one with no provider scenario", async () => {
    storeScenario(`${window.location.origin}/fhir`, { scenario: "provider" });
    renderLayout();
    expect(await screen.findByText("Page")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Switch server"));

    expect(await screen.findByText("Navigate to /")).toBeInTheDocument();
    expect(Object.keys(storedScenarios())).not.toContain(otherServer);
  });

  it("goes to the start page when the layout mounts again after a server change", async () => {
    storeScenario(`${window.location.origin}/fhir`, { scenario: "provider" });
    const first = renderLayout();
    expect(await screen.findByText("Page")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Switch server"));
    first.unmount();
    renderLayout();

    expect(await screen.findByText("Navigate to /")).toBeInTheDocument();
    expect(Object.keys(storedScenarios())).not.toContain(otherServer);
  });

  it("goes to the start page when the layout mounts again after the scenario is left", async () => {
    storeScenario(`${window.location.origin}/fhir`, { scenario: "provider" });
    const first = renderLayout();
    expect(await screen.findByText("Page")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Leave"));
    first.unmount();
    renderLayout();

    expect(await screen.findByText("Navigate to /")).toBeInTheDocument();
    expect(storedScenarios()).toEqual({});
  });

  it("goes to the start page when the tab holds a scenario only for another server", async () => {
    storeScenario(otherServer, { scenario: "provider" });
    renderLayout();

    expect(await screen.findByText("Navigate to /")).toBeInTheDocument();
    expect(storedScenarios()).toEqual({
      [otherServer]: { scenario: "provider" },
    });
  });

  it("goes to the start page when the scenario is left", async () => {
    storeScenario(`${window.location.origin}/fhir`, { scenario: "provider" });
    renderLayout();
    expect(await screen.findByText("Page")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Leave"));

    expect(await screen.findByText("Navigate to /")).toBeInTheDocument();
    expect(storedScenarios()).toEqual({});
  });

  it("goes to the start page while signed in", async () => {
    storeScenario(`${window.location.origin}/fhir`, { scenario: "provider" });
    status = { offered: true, signedIn: true, patient: "1" };
    renderLayout();

    expect(await screen.findByText("Navigate to /")).toBeInTheDocument();
  });
});
