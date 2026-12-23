import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Route } from "./index";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ options }),
  Navigate: ({ to }: { to: string }) => <p>{`Navigate to ${to}`}</p>,
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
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

const emptyBundle = { resourceType: "Bundle", type: "searchset", total: 0 };
let status: object;

function renderStartPage() {
  const StartPage = Route.options.component as ComponentType;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <StartPage />
    </QueryClientProvider>,
  );
}

describe("start route", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.startsWith("/auth/status")
          ? new Response(JSON.stringify(status))
          : new Response(JSON.stringify(emptyBundle)),
      ),
    );
  });

  it("goes to the member pages when the token names a patient", async () => {
    status = { offered: true, signedIn: true, patient: "1" };
    renderStartPage();

    expect(await screen.findByText("Navigate to /patient")).toBeInTheDocument();
  });

  it("goes to the provider pages with a provider scenario", async () => {
    localStorage.setItem("fhir-proxy-server-url", otherServer);
    sessionStorage.setItem(
      "fhir-open-scenario",
      JSON.stringify({ [otherServer]: { scenario: "provider" } }),
    );
    status = { offered: true, signedIn: false };
    renderStartPage();

    expect(
      await screen.findByText("Navigate to /provider"),
    ).toBeInTheDocument();
  });

  it("goes to the payer page with a payer scenario", async () => {
    localStorage.setItem("fhir-proxy-server-url", otherServer);
    sessionStorage.setItem(
      "fhir-open-scenario",
      JSON.stringify({ [otherServer]: { scenario: "payer" } }),
    );
    status = { offered: true, signedIn: false };
    renderStartPage();

    expect(await screen.findByText("Navigate to /payer")).toBeInTheDocument();
  });

  it("sends no Patient search and does not redirect when signed in with no patient", async () => {
    status = { offered: true, signedIn: true };
    renderStartPage();

    expect(
      await screen.findByText(/names no patient, provider or payer/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Navigate to/)).toBeNull();
    for (const [url] of vi.mocked(fetch).mock.calls) {
      expect(String(url)).not.toContain("Patient");
    }
  });

  it("shows the scenarios on a server that needs no sign-in", async () => {
    localStorage.setItem("fhir-proxy-server-url", otherServer);
    status = { offered: true, signedIn: false };
    renderStartPage();

    expect(
      await screen.findByRole("heading", { name: "Scenario" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "This FHIR server did not answer 401, so the app starts no sign-in.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Patient Access" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("This server has no Patient resources."),
    ).toBeInTheDocument();
  });

  it("shows the scenarios with the patient select on the server of this app when it needs no sign-in", async () => {
    status = { offered: false, reason: "x", signedIn: false };
    const bundle = {
      ...emptyBundle,
      total: 1,
      entry: [{ resource: { resourceType: "Patient", id: "pa-1" } }],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.startsWith("/auth/status")
          ? new Response(JSON.stringify(status))
          : new Response(JSON.stringify(bundle)),
      ),
    );
    renderStartPage();

    expect(
      await screen.findByRole("heading", { name: "Scenario" }),
    ).toBeInTheDocument();
    expect(await screen.findByRole("combobox")).toBeInTheDocument();
  });
});
