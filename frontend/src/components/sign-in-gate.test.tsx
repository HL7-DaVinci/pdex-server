import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fhirFetch } from "@/hooks/use-fhir-api";
import { useFhirServer } from "@/hooks/use-fhir-server";
import { DEFAULT_SIGN_IN_SCOPE } from "@/lib/sign-in";
import { SignedInUser, SignInGate, useSignInRequired } from "./sign-in-gate";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));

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

// The storage keeps the selected server and the open scenario from one test
// to the next
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  navigate.mockClear();
});

function selectOtherServer() {
  localStorage.setItem("fhir-proxy-server-url", otherServer);
}

/** The count requests that fetch got, also through the proxy. */
function countRequests() {
  return vi
    .mocked(fetch)
    .mock.calls.filter(([url]) =>
      decodeURIComponent(String(url)).includes("_summary=count"),
    );
}

const content = "Patient search";
const offered = {
  offered: true,
  authorizationEndpoint: "https://auth.example.org/authorize",
  tokenEndpoint: "https://auth.example.org/token",
  capabilities: [],
  signedIn: false,
};

let status: object;
let countAnswer: () => Response | Promise<Response>;

/** A FHIR request of the content, which the server answers with 401. */
function Content() {
  const { serverUrl } = useFhirServer();
  useQuery({
    queryKey: ["fhir", "Condition"],
    queryFn: () => fhirFetch(`${serverUrl}/Condition`),
  });
  return <p>{content}</p>;
}

function Required() {
  return <p>{`required: ${useSignInRequired()}`}</p>;
}

let requiredValues: (boolean | undefined)[] = [];

/** Keeps each value that the hook gives, render by render. */
function RecordRequired() {
  requiredValues.push(useSignInRequired());
  return null;
}

function renderWithQueries(children: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
  );
  return queryClient;
}

function renderGate(onOpenSettings = vi.fn()) {
  renderWithQueries(
    <SignInGate onOpenSettings={onOpenSettings}>
      <p>{content}</p>
    </SignInGate>,
  );
}

describe("SignInGate", () => {
  beforeEach(() => {
    countAnswer = () => new Response(null, { status: 401 });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("/auth/status")) {
          return new Response(JSON.stringify(status));
        }
        if (decodeURIComponent(url).includes("_summary=count")) {
          return countAnswer();
        }
        return new Response(null, { status: 401 });
      }),
    );
  });

  it("shows the endpoints, the client id, and Sign in when the client values are saved", async () => {
    status = {
      ...offered,
      client: {
        method: "client",
        clientId: "app-1",
        scope: "openid patient/*.rs",
      },
    };
    renderGate();

    expect(
      await screen.findByRole("button", { name: "Sign in" }),
    ).toBeInTheDocument();
    expect(screen.getByText(offered.authorizationEndpoint)).toBeInTheDocument();
    expect(screen.getByText(offered.tokenEndpoint)).toBeInTheDocument();
    expect(screen.getByText("app-1")).toBeInTheDocument();
    expect(screen.queryByText(content)).toBeNull();
    expect(countRequests()).toHaveLength(1);
  });

  it("opens the settings when no client values are saved", async () => {
    status = offered;
    const onOpenSettings = vi.fn();
    renderGate(onOpenSettings);

    fireEvent.click(
      await screen.findByRole("button", { name: "Open settings" }),
    );
    expect(onOpenSettings).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
  });

  it("signs in with the UDAP certificate in one step when the server offers UDAP and no values are saved", async () => {
    const authorizeUrl = "https://as.example/udap/authorize?state=abc";
    const udap = {
      offered: true,
      authorizationEndpoint: "https://as.example/udap/authorize",
      tokenEndpoint: "https://as.example/udap/token",
      registrationEndpoint: "https://as.example/udap/register",
      clientUri: "https://app.example/fhir",
    };
    status = { offered: false, signedIn: false, udap };
    const fetchMock = vi.fn<
      (url: string, init?: RequestInit) => Promise<Response>
    >(async (url) => {
      if (url.startsWith("/auth/status")) {
        return new Response(JSON.stringify(status));
      }
      if (url === "/auth/client") {
        return new Response(null, { status: 204 });
      }
      if (url === "/auth/login") {
        return new Response(JSON.stringify({ authorizeUrl }));
      }
      return new Response(null, { status: 401 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    renderGate();

    const signIn = await screen.findByRole("button", { name: "Sign in" });
    expect(screen.getAllByRole("button", { name: "Sign in" })).toHaveLength(1);
    expect(screen.getByText(udap.authorizationEndpoint)).toBeInTheDocument();
    expect(screen.getByText(udap.tokenEndpoint)).toBeInTheDocument();
    expect(screen.getByText(udap.registrationEndpoint)).toBeInTheDocument();
    fireEvent.click(signIn);
    await waitFor(() => expect(assign).toHaveBeenCalledWith(authorizeUrl));
    const auth = fetchMock.mock.calls.filter(
      ([url]) => url === "/auth/client" || url === "/auth/login",
    );
    expect(auth.map(([url]) => url)).toEqual(["/auth/client", "/auth/login"]);
    expect(JSON.parse(String(auth[0][1]?.body))).toEqual({
      server: "/fhir",
      method: "udap",
      scope: DEFAULT_SIGN_IN_SCOPE,
    });
    expect(JSON.parse(String(auth[1][1]?.body))).toEqual({
      server: "/fhir",
      authorizationEndpoint: udap.authorizationEndpoint,
      tokenEndpoint: udap.tokenEndpoint,
      registrationEndpoint: udap.registrationEndpoint,
    });
    vi.unstubAllGlobals();
  });

  it("says that the app found no sign-in, with the plain http reason and the reason of a failed sign-in", async () => {
    const reason = "The server URL uses plain http.";
    status = {
      offered: false,
      plainHttp: true,
      reason,
      signedIn: false,
      error: "The sign-in failed",
    };
    renderGate();

    expect(
      await screen.findByText("The app found no sign-in for this server."),
    ).toBeInTheDocument();
    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(screen.getByText("The sign-in failed")).toBeInTheDocument();
    expect(screen.queryByText(content)).toBeNull();
  });

  it("shows the content and sends no count request when the status is signed in", async () => {
    status = { ...offered, signedIn: true };
    renderGate();

    expect(await screen.findByText(content)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Sign in" })).toBeNull();
    expect(countRequests()).toHaveLength(0);
  });

  it("gives the same decision to a caller outside the gate", async () => {
    status = offered;
    const { unmount } = render(
      <QueryClientProvider client={new QueryClient()}>
        <Required />
      </QueryClientProvider>,
    );
    expect(screen.getByText("required: undefined")).toBeInTheDocument();
    expect(await screen.findByText("required: true")).toBeInTheDocument();
    unmount();

    status = { ...offered, signedIn: true };
    renderWithQueries(<Required />);
    expect(await screen.findByText("required: false")).toBeInTheDocument();
  });

  it("reads the status again and shows the page when a later FHIR request answers 401 while signed in", async () => {
    let statusCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.startsWith("/auth/status")
          ? new Response(
              JSON.stringify({ ...offered, signedIn: statusCalls++ === 0 }),
            )
          : new Response(null, { status: 401 }),
      ),
    );
    renderWithQueries(
      <SignInGate onOpenSettings={vi.fn()}>
        <Content />
      </SignInGate>,
    );

    expect(
      await screen.findByRole("button", { name: "Open settings" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(content)).toBeNull();
    expect(statusCalls).toBe(2);
    expect(countRequests()).toHaveLength(1);
  });

  it("shows the content on the server of this app when the count request does not answer 401 while signed out", async () => {
    status = { offered: false, reason: "x", signedIn: false };
    countAnswer = () =>
      new Response(JSON.stringify({ resourceType: "Bundle", total: 0 }));
    renderGate();

    expect(await screen.findByText(content)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Sign in" })).toBeNull();
    expect(countRequests()).toHaveLength(1);
  });

  it("gives no decision on the server of this app while signed out until the count answer arrives", async () => {
    status = offered;
    let answer = (_response: Response) => {};
    countAnswer = () =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      });
    renderWithQueries(<Required />);

    await waitFor(() => expect(countRequests()).toHaveLength(1));
    expect(screen.getByText("required: undefined")).toBeInTheDocument();
    answer(new Response(JSON.stringify({ resourceType: "Bundle", total: 0 })));
    expect(await screen.findByText("required: false")).toBeInTheDocument();
  });

  it("never gives false on the server of this app while signed out when the count request answers 401", async () => {
    status = offered;
    requiredValues = [];
    renderWithQueries(
      <>
        <Required />
        <RecordRequired />
      </>,
    );

    expect(await screen.findByText("required: true")).toBeInTheDocument();
    expect(requiredValues).not.toContain(false);
    expect(countRequests()).toHaveLength(1);
  });

  it("shows the page on the server of this app when a later FHIR request answers 401 while signed out", async () => {
    status = offered;
    let countCalls = 0;
    countAnswer = () =>
      countCalls++ === 0
        ? new Response(JSON.stringify({ resourceType: "Bundle", total: 0 }))
        : new Response(null, { status: 401 });
    renderWithQueries(
      <SignInGate onOpenSettings={vi.fn()}>
        <Content />
      </SignInGate>,
    );

    await screen.findByText(content);
    expect(
      await screen.findByRole("button", { name: "Open settings" }),
    ).toBeInTheDocument();
    expect(countCalls).toBe(2);
    const statusRequests = vi
      .mocked(fetch)
      .mock.calls.filter(([url]) => String(url).startsWith("/auth/status"));
    expect(statusRequests).toHaveLength(1);
  });

  it("does not read the status again for a 401 while signed out", async () => {
    status = { ...offered, error: "The sign-in failed" };
    const queryClient = renderWithQueries(
      <SignInGate onOpenSettings={vi.fn()}>
        <p>{content}</p>
      </SignInGate>,
    );
    await screen.findByText("The sign-in failed");

    await expect(
      queryClient.fetchQuery({
        queryKey: ["fhir", "Condition"],
        queryFn: () => fhirFetch(`${window.location.origin}/fhir/Condition`),
      }),
    ).rejects.toMatchObject({ status: 401 });
    const statusRequests = vi
      .mocked(fetch)
      .mock.calls.filter(([url]) => String(url).startsWith("/auth/status"));
    expect(statusRequests).toHaveLength(1);
    expect(screen.getByText("The sign-in failed")).toBeInTheDocument();
  });

  it("shows the page when the count request of another server answers 401", async () => {
    status = offered;
    selectOtherServer();
    renderGate();

    expect(
      await screen.findByRole("button", { name: "Open settings" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(content)).toBeNull();
    expect(countRequests()).toHaveLength(1);
  });

  it("names the three scenarios and shows no patient select on another server", async () => {
    status = offered;
    selectOtherServer();
    renderGate();

    expect(
      await screen.findByRole("button", { name: "Open settings" }),
    ).toBeInTheDocument();
    for (const name of [
      "Patient Access",
      "Provider Access",
      "Payer-to-Payer",
    ]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    expect(
      screen.getByText("The B2B sign-in is not built.", { exact: false }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Not built.")).toHaveLength(1);
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("shows the content and the reason of a failed sign-in when the count request does not answer 401", async () => {
    status = { ...offered, error: "The sign-in failed" };
    countAnswer = () =>
      new Response(JSON.stringify({ resourceType: "Bundle", total: 0 }));
    selectOtherServer();
    renderGate();

    expect(await screen.findByText("The sign-in failed")).toBeInTheDocument();
    expect(screen.getByText(content)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Sign in" })).toBeNull();
  });

  it("shows the page when a later FHIR request answers 401", async () => {
    status = offered;
    let countCalls = 0;
    countAnswer = () =>
      countCalls++ === 0
        ? new Response(JSON.stringify({ resourceType: "Bundle", total: 0 }))
        : new Response(null, { status: 401 });
    selectOtherServer();
    renderWithQueries(
      <SignInGate onOpenSettings={vi.fn()}>
        <Content />
      </SignInGate>,
    );

    await screen.findByText(content);
    expect(
      await screen.findByRole("button", { name: "Open settings" }),
    ).toBeInTheDocument();
    expect(countCalls).toBe(2);
  });
});

describe("SignedInUser", () => {
  it("shows who is signed in and Sign out", async () => {
    const fhirUser = `${window.location.origin}/fhir/Patient/1002`;
    status = { ...offered, signedIn: true, fhirUser };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(status))),
    );
    renderWithQueries(<SignedInUser />);

    const label = await screen.findByText("Signed in as Patient/1002");
    expect(label).toHaveAttribute("title", fhirUser);
    expect(
      screen.getByRole("button", { name: "Sign out" }),
    ).toBeInTheDocument();
  });

  it("shows the type and the id of a fhirUser with a version", async () => {
    const fhirUser = `${window.location.origin}/fhir/Practitioner/123/_history/4`;
    status = { ...offered, signedIn: true, fhirUser };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(status))),
    );
    renderWithQueries(<SignedInUser />);

    const label = await screen.findByText("Signed in as Practitioner/123");
    expect(label).toHaveAttribute("title", fhirUser);
  });

  it("names the scenario of a patient sign-in on the own server", async () => {
    const fhirUser = `${window.location.origin}/fhir/Patient/1002`;
    status = { ...offered, signedIn: true, fhirUser, patient: "1002" };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(status))),
    );
    renderWithQueries(<SignedInUser />);

    expect(await screen.findByText("Patient Access")).toBeInTheDocument();
    expect(screen.getByText("Signed in as Patient/1002")).toBeInTheDocument();
  });

  it("names the scenario of a patient sign-in on another server", async () => {
    selectOtherServer();
    status = { ...offered, signedIn: true, patient: "1002" };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(status))),
    );
    renderWithQueries(<SignedInUser />);

    expect(await screen.findByText("Patient Access")).toBeInTheDocument();
  });

  it("names no scenario for a sign-in with no patient", async () => {
    const fhirUser = `${window.location.origin}/fhir/Practitioner/123`;
    status = { ...offered, signedIn: true, fhirUser };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(status))),
    );
    renderWithQueries(<SignedInUser />);

    await screen.findByText("Signed in as Practitioner/123");
    expect(screen.queryByText("Patient Access")).toBeNull();
  });

  /** Answers the status and a count request that needs no sign-in. */
  function stubOpenServer() {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.startsWith("/auth/status")
          ? new Response(JSON.stringify(status))
          : new Response(JSON.stringify({ resourceType: "Bundle", total: 0 })),
      ),
    );
  }

  function storeChoice(serverUrl: string) {
    sessionStorage.setItem(
      "fhir-open-scenario",
      JSON.stringify({
        [serverUrl]: { scenario: "patient", memberId: "pa-1" },
      }),
    );
  }

  it("shows the open scenario with no login in the app config", async () => {
    storeChoice(`${window.location.origin}/fhir`);
    stubOpenServer();
    const config = window.APP_CONFIG;
    window.APP_CONFIG = { ...config, login: undefined };
    try {
      renderWithQueries(<SignedInUser />);

      expect(await screen.findByText("Patient Access")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Leave scenario" }),
      ).toBeInTheDocument();
    } finally {
      window.APP_CONFIG = config;
    }
  });

  it("shows the open scenario of a server that needs no sign-in, and leaves it", async () => {
    selectOtherServer();
    storeChoice(otherServer);
    status = offered;
    stubOpenServer();
    renderWithQueries(<SignedInUser />);

    expect(await screen.findByText("Patient Access")).toBeInTheDocument();
    expect(screen.getByText("Patient/pa-1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Leave scenario" }));

    expect(
      JSON.parse(sessionStorage.getItem("fhir-open-scenario") ?? ""),
    ).toEqual({});
    expect(screen.queryByText("Patient Access")).toBeNull();
    expect(navigate).toHaveBeenCalledWith({ to: "/" });
  });

  it("shows the provider scenario with no patient, and leaves it", async () => {
    selectOtherServer();
    sessionStorage.setItem(
      "fhir-open-scenario",
      JSON.stringify({ [otherServer]: { scenario: "provider" } }),
    );
    status = offered;
    stubOpenServer();
    renderWithQueries(<SignedInUser />);

    expect(await screen.findByText("Provider Access")).toBeInTheDocument();
    expect(screen.queryByText("Patient Access")).toBeNull();
    expect(screen.queryByText(/Patient\//)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Leave scenario" }));

    expect(
      JSON.parse(sessionStorage.getItem("fhir-open-scenario") ?? ""),
    ).toEqual({});
    expect(screen.queryByText("Provider Access")).toBeNull();
    expect(navigate).toHaveBeenCalledWith({ to: "/" });
  });

  it("shows no open scenario while the server requires a sign-in", async () => {
    selectOtherServer();
    storeChoice(otherServer);
    status = offered;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.startsWith("/auth/status")
          ? new Response(JSON.stringify(status))
          : new Response(null, { status: 401 }),
      ),
    );
    renderWithQueries(
      <>
        <Required />
        <SignedInUser />
      </>,
    );

    await screen.findByText("required: true");
    expect(screen.queryByText("Patient Access")).toBeNull();
  });
});
