import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Route } from "./__root";

vi.mock("@tanstack/react-router", () => ({
  createRootRoute: (options: object) => ({ options }),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
  Outlet: () => <p>Page</p>,
  useNavigate: () => vi.fn(),
  useLocation: ({
    select,
  }: {
    select: (location: { href: string }) => string;
  }) => select({ href: "/" }),
}));
// jsdom has no matchMedia, which the theme reads
vi.mock("@/components/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("@tanstack/react-devtools", () => ({ TanStackDevtools: () => null }));
vi.mock("@tanstack/react-router-devtools", () => ({
  TanStackRouterDevtoolsPanel: () => null,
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

function renderRoot() {
  const Root = Route.options.component as ComponentType;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <Root />
    </QueryClientProvider>,
  );
}

describe("root navigation", () => {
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

  it("shows the member items when the token names a patient", async () => {
    status = { offered: true, signedIn: true, patient: "1" };
    renderRoot();

    expect(await screen.findByText("Patient record")).toBeInTheDocument();
    expect(screen.queryByText("Patients")).toBeNull();
  });

  it("shows Patients when signed in with no patient", async () => {
    status = { offered: true, signedIn: true };
    renderRoot();

    expect(await screen.findByText("Patients")).toBeInTheDocument();
    expect(screen.queryByText("Patient record")).toBeNull();
  });

  it("shows no items on a server that needs no sign-in with no scenario", async () => {
    localStorage.setItem("fhir-proxy-server-url", otherServer);
    status = { offered: true, signedIn: false };
    renderRoot();

    // The gate shows the page only after the decision
    await screen.findByText("Page");
    expect(screen.queryByText("Patients")).toBeNull();
    expect(screen.queryByText("Patient record")).toBeNull();
  });

  it("shows the member items for the open scenario of the server", async () => {
    localStorage.setItem("fhir-proxy-server-url", otherServer);
    sessionStorage.setItem(
      "fhir-open-scenario",
      JSON.stringify({
        [otherServer]: { scenario: "patient", memberId: "pa-1" },
      }),
    );
    status = { offered: true, signedIn: false };
    renderRoot();

    expect(await screen.findByText("Patient record")).toBeInTheDocument();
    expect(screen.getByText("Leave scenario")).toBeInTheDocument();
  });

  it("shows the provider items for a provider scenario of the server", async () => {
    localStorage.setItem("fhir-proxy-server-url", otherServer);
    sessionStorage.setItem(
      "fhir-open-scenario",
      JSON.stringify({ [otherServer]: { scenario: "provider" } }),
    );
    status = { offered: true, signedIn: false };
    renderRoot();

    expect(await screen.findByText("Match")).toBeInTheDocument();
    expect(screen.getByText("Groups")).toBeInTheDocument();
    expect(screen.getByText("Provider Access")).toBeInTheDocument();
    expect(screen.queryByText("Patient record")).toBeNull();
  });

  it("shows the one payer item and its badge for a payer scenario", async () => {
    localStorage.setItem("fhir-proxy-server-url", otherServer);
    sessionStorage.setItem(
      "fhir-open-scenario",
      JSON.stringify({ [otherServer]: { scenario: "payer" } }),
    );
    status = { offered: true, signedIn: false };
    renderRoot();

    const link = await screen.findByRole("link", {
      name: "Lists",
    });
    expect(link).toBeInTheDocument();
    expect(screen.getByText("Treatment Relationships")).toBeInTheDocument();
    expect(screen.queryByText("Match")).toBeNull();
  });
});
