import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Route } from "./__root";

// jsdom has no matchMedia, which the theme reads
vi.mock("@/components/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("@tanstack/react-devtools", () => ({ TanStackDevtools: () => null }));
vi.mock("@tanstack/react-router-devtools", () => ({
  TanStackRouterDevtoolsPanel: () => null,
}));

// The server list is read at import, and a server with no sign-in shows the menu
const otherServer = vi.hoisted(() => {
  const url = "https://other.example.org/fhir";
  window.APP_CONFIG = {
    proxy: { passthrough: false },
    login: {},
    fhirServers: [{ name: "Other", url }],
  };
  return url;
});

it("marks the current page in the menu, with a search in the URL", async () => {
  localStorage.setItem("fhir-proxy-server-url", otherServer);
  sessionStorage.setItem(
    "fhir-open-scenario",
    JSON.stringify({ [otherServer]: { scenario: "provider" } }),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response('{"offered":true,"signedIn":false}')),
  );
  const root = createRootRoute({ component: Route.options.component });
  const router = createRouter({
    routeTree: root.addChildren(
      ["/provider", "/provider/groups"].map((path) =>
        createRoute({ getParentRoute: () => root, path }),
      ),
    ),
    history: createMemoryHistory({ initialEntries: ["/provider?step=send"] }),
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  const match = await screen.findByRole("link", { name: "Match" });
  expect(match).toHaveAttribute("aria-current", "page");
  const groups = screen.getByRole("link", { name: "Groups" });
  expect(groups).not.toHaveAttribute("aria-current");
});
