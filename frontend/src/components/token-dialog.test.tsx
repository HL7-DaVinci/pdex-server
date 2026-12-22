import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignedInUser } from "./sign-in-gate";

// Proxy mode must be on before fhir-config loads. Sign-in and the token view
// are switched per test.
const { appConfig } = vi.hoisted(() => {
  const appConfig = {
    proxy: { passthrough: false },
    fhirServers: [{ name: "Own", url: `${window.location.origin}/fhir` }],
  };
  window.APP_CONFIG = appConfig;
  return { appConfig };
});

vi.mock("@/components/code-view", () => ({
  CodeView: ({ value, label }: { value: string; label: string }) => (
    <section aria-label={label}>{value}</section>
  ),
}));

const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));

const encode = (value: object) =>
  btoa(JSON.stringify(value))
    .replace(/=+$/, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
const jwt = `${encode({ alg: "RS256" })}.${encode({ sub: "client-1", exp: 1893456000, iat: 1893452400 })}.signature`;

const signedIn = {
  offered: true,
  signedIn: true,
  grant: "client_credentials",
  scope: "system/*.rs",
  expiresAt: "2030-01-01T00:00:00Z",
  udapB2b: { offered: true, tokenEndpoint: "https://auth.example.org/token" },
};

let status: object;
let tokenAnswer: () => Response;
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
  async (url) =>
    url.startsWith("/auth/token")
      ? tokenAnswer()
      : new Response(JSON.stringify(status)),
);
const tokenReads = () =>
  fetchMock.mock.calls.filter(([url]) => url.startsWith("/auth/token"));

function renderHeader() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <SignedInUser />
    </QueryClientProvider>,
  );
}

const viewToken = () => screen.findByRole("button", { name: "View token" });

describe("TokenDialog", () => {
  const writeText = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    fetchMock.mockClear();
    writeText.mockClear();
    status = signedIn;
    tokenAnswer = () => new Response(JSON.stringify({ accessToken: jwt }));
    window.APP_CONFIG = { ...appConfig, login: { tokenView: true } };
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  });

  it("shows the button only with the flag", async () => {
    window.APP_CONFIG = { ...appConfig, login: {} };
    renderHeader();
    await screen.findByRole("button", { name: "Sign out" });

    expect(screen.queryByRole("button", { name: "View token" })).toBeNull();
  });

  it("shows no button when nobody is signed in", async () => {
    status = { offered: true, signedIn: false };
    renderHeader();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    expect(screen.queryByRole("button", { name: "View token" })).toBeNull();
  });

  it("shows the button for a patient sign-in", async () => {
    status = {
      offered: true,
      signedIn: true,
      patient: "1",
      grant: "authorization_code",
    };
    renderHeader();

    expect(await viewToken()).toBeInTheDocument();
  });

  it("requests no token before the dialog opens", async () => {
    renderHeader();
    await viewToken();

    expect(tokenReads()).toHaveLength(0);
  });

  it("shows the token and copies it and the Authorization header", async () => {
    renderHeader();
    fireEvent.click(await viewToken());

    expect(await screen.findByText(jwt)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy token" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(jwt));
    fireEvent.click(
      screen.getByRole("button", { name: "Copy Authorization header" }),
    );
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(`Authorization: Bearer ${jwt}`),
    );
    expect(screen.getByText("system/*.rs")).toBeInTheDocument();
    expect(
      screen.getByText("https://auth.example.org/token"),
    ).toBeInTheDocument();
  });

  it("shows the decoded header and payload and the times of a JWT", async () => {
    renderHeader();
    fireEvent.click(await viewToken());

    const header = await screen.findByLabelText("Token header");
    expect(JSON.parse(header.textContent ?? "")).toEqual({ alg: "RS256" });
    expect(
      JSON.parse(screen.getByLabelText("Token payload").textContent ?? ""),
    ).toMatchObject({ sub: "client-1" });
    expect(screen.getByRole("heading", { name: "Header" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Payload" }),
    ).toBeInTheDocument();
    expect(screen.getByText("2030-01-01T00:00:00.000Z")).toBeInTheDocument();
    expect(
      screen.getByText("The signature is not checked.", { exact: false }),
    ).toBeInTheDocument();
  });

  it("says that an opaque token is not a JWT", async () => {
    tokenAnswer = () =>
      new Response(JSON.stringify({ accessToken: "opaque-value" }));
    renderHeader();
    fireEvent.click(await viewToken());

    expect(
      await screen.findByText("The token is not a JWT."),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Token payload")).toBeNull();
  });

  it("shows the reason of a failed request", async () => {
    tokenAnswer = () =>
      new Response("Token view is not enabled", { status: 404 });
    renderHeader();
    fireEvent.click(await viewToken());

    expect(
      await screen.findByText("Token view is not enabled"),
    ).toBeInTheDocument();
  });

  it("drops the token on close and requests it again on a second open", async () => {
    renderHeader();
    fireEvent.click(await viewToken());
    await screen.findByText(jwt);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByText(jwt)).toBeNull());
    expect(document.body.textContent).not.toContain(jwt);

    fireEvent.click(screen.getByRole("button", { name: "View token" }));
    await screen.findByText(jwt);
    expect(tokenReads()).toHaveLength(2);
  });

  it("writes the token to no storage and keeps it out of the query cache", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <SignedInUser />
      </QueryClientProvider>,
    );
    fireEvent.click(await viewToken());
    await screen.findByText(jwt);

    const stored = (storage: Storage) =>
      Array.from({ length: storage.length }, (_, index) => {
        const key = storage.key(index) ?? "";
        return `${key}=${storage.getItem(key)}`;
      }).join("\n");
    expect(stored(localStorage)).not.toContain(jwt);
    expect(stored(sessionStorage)).not.toContain(jwt);
    expect(
      JSON.stringify(
        client
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data),
      ),
    ).not.toContain(jwt);
  });

  it("gives the token block an accessible name", async () => {
    renderHeader();
    fireEvent.click(await viewToken());

    expect(
      await screen.findByRole("region", { name: "Access token" }),
    ).toHaveTextContent(jwt);
  });

  it("asks for the token with no cache", async () => {
    renderHeader();
    fireEvent.click(await viewToken());
    await screen.findByText(jwt);

    expect(tokenReads()[0][1]).toMatchObject({ cache: "no-store" });
  });

  it("shows the token endpoint of a UDAP patient sign-in", async () => {
    status = {
      offered: true,
      signedIn: true,
      patient: "1",
      grant: "authorization_code",
      tokenEndpoint: "https://plain.example.org/token",
      client: { method: "udap", scope: "openid" },
      udap: { offered: true, tokenEndpoint: "https://udap.example.org/token" },
    };
    renderHeader();
    fireEvent.click(await viewToken());

    expect(
      await screen.findByText("https://udap.example.org/token"),
    ).toBeInTheDocument();
    expect(screen.queryByText("https://plain.example.org/token")).toBeNull();
  });

  it("shows the plain token endpoint of a client sign-in", async () => {
    status = {
      offered: true,
      signedIn: true,
      patient: "1",
      grant: "authorization_code",
      tokenEndpoint: "https://plain.example.org/token",
      client: {
        method: "client",
        clientId: "c",
        scope: "openid",
        hasSecret: false,
      },
      udap: { offered: true, tokenEndpoint: "https://udap.example.org/token" },
    };
    renderHeader();
    fireEvent.click(await viewToken());

    expect(
      await screen.findByText("https://plain.example.org/token"),
    ).toBeInTheDocument();
    expect(screen.queryByText("https://udap.example.org/token")).toBeNull();
  });
});
