import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SIGN_IN_SCOPE, setStoredSignInFields } from "@/lib/sign-in";
import {
  OpenB2bStart,
  OpenPatientPicker,
  ScenarioChooser,
} from "./scenario-chooser";
import { SignInGate } from "./sign-in-gate";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
  useLocation: ({
    select,
  }: {
    select: (location: { href: string }) => string;
  }) => select({ href: "/" }),
}));

// The server list of the app is read when fhir-config loads, so proxy mode
// must be on before the imports run
vi.hoisted(() => {
  window.APP_CONFIG = {
    proxy: { passthrough: false },
    login: { people: true },
  };
});

const authorizeUrl = "https://as.example/udap/authorize?state=abc";
const endpoints = {
  authorizationEndpoint: "https://as.example/udap/authorize",
  tokenEndpoint: "https://as.example/udap/token",
  registrationEndpoint: "https://as.example/udap/register",
};
const savedUdap = {
  offered: false,
  signedIn: false,
  udap: { offered: true, ...endpoints },
  client: { method: "udap", scope: DEFAULT_SIGN_IN_SCOPE },
};
const defaultPeople = {
  practitioners: [{ id: "pr-1", name: "Jane Doe" }],
  patients: [{ id: "pa-1", name: "Sam Roe" }],
};

let status: object;
let people: () => Response;
let patientSearch: () => Response;
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
  async (url) => {
    if (url.startsWith("/auth/status")) {
      return new Response(JSON.stringify(status));
    }
    if (url === "/auth/people") {
      return people();
    }
    if (url === "/auth/login") {
      return new Response(JSON.stringify({ authorizeUrl }));
    }
    if (url === "/auth/client") {
      return new Response(null, { status: 204 });
    }
    const decoded = decodeURIComponent(url);
    if (decoded.includes("/Patient?") && !decoded.includes("_summary=count")) {
      return patientSearch();
    }
    // The Patient count request
    return new Response(null, { status: 401 });
  },
);
const assign = vi.fn();

function renderGate() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <SignInGate onOpenSettings={vi.fn()}>
        <p>Patient search</p>
      </SignInGate>
    </QueryClientProvider>,
  );
}

/** The path and the body of each `/auth/client` and `/auth/login` call. */
function signInCalls() {
  return fetchMock.mock.calls
    .filter(([url]) => url === "/auth/client" || url === "/auth/login")
    .map(([url, init]) => [url, JSON.parse(String(init?.body))]);
}

async function openPatientSelect() {
  const patient = await screen.findByRole("combobox", { name: "Patient" });
  // The select is disabled until the list arrives
  await waitFor(() => expect(patient).toBeEnabled());
  fireEvent.keyDown(patient, { key: "Enter" });
}

async function chooseAndSignIn(name: string) {
  await openPatientSelect();
  fireEvent.click(screen.getByRole("option", { name }));
  // The open select hides the rest of the page from role queries
  const signIn = await screen.findByRole("button", { name: "Sign in" });
  await waitFor(() => expect(signIn).toBeEnabled());
  fireEvent.click(signIn);
  await waitFor(() => expect(assign).toHaveBeenCalledWith(authorizeUrl));
}

/** A search Bundle with one Patient for each id, and `total`. */
function patients(ids: string[], total = ids.length) {
  return new Response(
    JSON.stringify({
      resourceType: "Bundle",
      type: "searchset",
      total,
      entry: ids.map((id) => ({
        resource: {
          resourceType: "Patient",
          id,
          name: [{ family: "Roe", given: ["Sam"] }],
        },
      })),
    }),
  );
}

function renderOpenPicker() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <OpenPatientPicker />
    </QueryClientProvider>,
  );
}

describe("ScenarioChooser", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    navigate.mockClear();
    patientSearch = () => patients(["pa-1", "pa-2"]);
    fetchMock.mockClear();
    assign.mockClear();
    people = () => new Response(JSON.stringify(defaultPeople));
    // jsdom has no scrollIntoView, which the open select calls
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("location", { ...window.location, assign });
  });

  it("signs in as a patient with the patient scope", async () => {
    // With no saved values, the save takes the stored scope and only the
    // sign-in call has PATIENT_SCOPE. The stored scope differs from
    // PATIENT_SCOPE, so the two calls show which scope each one got.
    const storedScope = "openid fhirUser launch/patient patient/*.cruds";
    setStoredSignInFields("/fhir", {
      clientId: "",
      scope: storedScope,
      method: "udap",
    });
    status = { offered: false, signedIn: false, udap: savedUdap.udap };
    renderGate();
    expect(
      await screen.findByRole("button", { name: "Sign in" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("checkbox", {
        name: "Skip the sign-in form of the authorization server",
      }),
    ).toBeChecked();
    await chooseAndSignIn("Sam Roe Patient/pa-1");
    expect(signInCalls()).toEqual([
      ["/auth/client", { server: "/fhir", method: "udap", scope: storedScope }],
      [
        "/auth/login",
        {
          server: "/fhir",
          ...endpoints,
          loginHint: "Patient/pa-1",
          skipForm: true,
          scope:
            "openid fhirUser launch/patient patient/*.rs patient/Consent.cu",
        },
      ],
    ]);
  });

  it("names the scenarios and gives controls only to Patient Access", async () => {
    status = savedUdap;
    renderGate();
    await screen.findByRole("combobox", { name: "Patient" });
    for (const name of [
      "Patient Access",
      "Provider Access",
      "Treatment Relationships",
      "Payer-to-Payer",
    ]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    expect(screen.getAllByText("Not built.")).toHaveLength(1);
    // The one Sign in button
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getAllByRole("combobox")).toHaveLength(1);
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByText(/without a person/)).toBeNull();
    expect(screen.queryByText(/Practitioner/)).toBeNull();
  });

  it("shows the reference of each patient, so equal names are distinct", async () => {
    people = () =>
      new Response(
        JSON.stringify({
          practitioners: [],
          patients: [
            { id: "pa-1", name: "Sam Roe" },
            { id: "pa-2", name: "Sam Roe" },
          ],
        }),
      );
    status = savedUdap;
    renderGate();
    await openPatientSelect();
    const names = screen
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(names).toEqual(["Sam Roe Patient/pa-1", "Sam Roe Patient/pa-2"]);
    expect(screen.getByText("Patient/pa-1")).toHaveClass(
      "font-mono",
      "text-xs",
      "text-muted-foreground",
    );
  });

  it("shows the plain sign-in when the people read fails", async () => {
    people = () => new Response(null, { status: 500 });
    status = savedUdap;
    renderGate();
    expect(
      await screen.findByText(
        "The app could not read the people of this server.",
      ),
    ).toBeInTheDocument();
    const patientAccess = screen
      .getByRole("heading", { name: "Patient Access" })
      .closest('[data-slot="card"]');
    expect(patientAccess).toHaveTextContent(
      "The app could not read the people of this server.",
    );
    expect(patientAccess).toHaveTextContent(endpoints.authorizationEndpoint);
    for (const name of [
      "Provider Access",
      "Treatment Relationships",
      "Payer-to-Payer",
    ]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("shows no enabled sign-in when the server has no Patient resources", async () => {
    people = () =>
      new Response(JSON.stringify({ practitioners: [], patients: [] }));
    status = savedUdap;
    renderGate();
    expect(
      await screen.findByText("This server has no Patient resources."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("shows a plain child and the scenarios with no patient select", () => {
    render(
      <ScenarioChooser
        provider={<p>Provider content</p>}
        payer={<p>Payer content</p>}
      >
        <p>Plain sign-in</p>
      </ScenarioChooser>,
    );
    expect(screen.getByText("Plain sign-in")).toBeInTheDocument();
    for (const name of [
      "Patient Access",
      "Provider Access",
      "Treatment Relationships",
      "Payer-to-Payer",
    ]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("lists the Patient resources of an open server and starts the scenario", async () => {
    renderOpenPicker();
    expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();
    await openPatientSelect();
    const names = screen
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(names).toEqual(["Sam Roe Patient/pa-1", "Sam Roe Patient/pa-2"]);
    expect(screen.queryByText(/The select shows/)).toBeNull();
    expect(
      fetchMock.mock.calls.some(([url]) =>
        decodeURIComponent(url).includes("_sort=family,given"),
      ),
    ).toBe(true);

    fireEvent.click(
      screen.getByRole("option", { name: "Sam Roe Patient/pa-2" }),
    );
    const start = await screen.findByRole("button", { name: "Start" });
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.click(start);

    expect(
      JSON.parse(sessionStorage.getItem("fhir-open-scenario") ?? ""),
    ).toEqual({
      [`${window.location.origin}/fhir`]: {
        scenario: "patient",
        memberId: "pa-2",
      },
    });
    expect(navigate).toHaveBeenCalledWith({ to: "/patient" });
  });

  it("says how many Patient resources the select shows of the total", async () => {
    patientSearch = () => patients(["pa-1", "pa-2"], 120);
    renderOpenPicker();
    expect(
      await screen.findByText("This shows 2 of 120 Patient resources."),
    ).toBeInTheDocument();
  });

  it("says that an open server has no Patient resources", async () => {
    patientSearch = () => patients([]);
    renderOpenPicker();
    expect(
      await screen.findByText("This server has no Patient resources."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("shows the error of a failed Patient read on an open server", async () => {
    patientSearch = () => new Response(null, { status: 500 });
    renderOpenPicker();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
  });

  it("starts the Provider Access scenario on an open server", () => {
    render(
      <ScenarioChooser
        provider={<OpenB2bStart scenario="provider" />}
        payer={<OpenB2bStart scenario="payer" />}
      >
        <p>Patient picker</p>
      </ScenarioChooser>,
    );
    const card = screen
      .getByRole("heading", { name: "Provider Access" })
      .closest('[data-slot="card"]') as HTMLElement;
    expect(within(card).queryByText("Not built.")).toBeNull();

    fireEvent.click(within(card).getByRole("button", { name: "Start" }));

    expect(
      JSON.parse(sessionStorage.getItem("fhir-open-scenario") ?? ""),
    ).toEqual({
      [`${window.location.origin}/fhir`]: { scenario: "provider" },
    });
    expect(navigate).toHaveBeenCalledWith({ to: "/provider" });
  });

  it("starts the payer scenario on an open server", () => {
    render(
      <ScenarioChooser
        provider={<p>Provider content</p>}
        payer={<OpenB2bStart scenario="payer" />}
      >
        <p>Patient picker</p>
      </ScenarioChooser>,
    );
    const card = screen
      .getByRole("heading", { name: "Treatment Relationships" })
      .closest('[data-slot="card"]') as HTMLElement;
    expect(card).toHaveTextContent(
      "A payer maintains the list of providers that treat each member.",
    );

    fireEvent.click(within(card).getByRole("button", { name: "Start" }));

    expect(
      JSON.parse(sessionStorage.getItem("fhir-open-scenario") ?? ""),
    ).toEqual({
      [`${window.location.origin}/fhir`]: { scenario: "payer" },
    });
    expect(navigate).toHaveBeenCalledWith({ to: "/payer" });
  });
});
