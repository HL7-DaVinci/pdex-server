import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { Group, PractitionerRole } from "fhir/r4";
import type { ComponentType, ReactNode } from "react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { newList } from "@/lib/treatment-relationship";
import { Route } from "./index";

// Sign-in is offered only when the app runs with its proxy and a login
vi.hoisted(() => {
  window.APP_CONFIG = { proxy: { passthrough: false }, login: {} };
});

const router = vi.hoisted(() => {
  let search: Record<string, unknown> = {};
  const listeners = new Set<() => void>();
  return {
    get: () => search,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next: Record<string, unknown>) => {
      search = next;
      for (const listener of listeners) listener();
    },
  };
});
vi.mock("@tanstack/react-router", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    createFileRoute: () => (options: object) => ({
      options,
      useSearch: () => useSyncExternalStore(router.subscribe, router.get),
    }),
    useNavigate:
      () =>
      (options: {
        search: (previous: Record<string, unknown>) => Record<string, unknown>;
      }) =>
        router.set(options.search(router.get())),
    Link: ({
      children,
      search,
      to: _to,
      ...props
    }: {
      children: ReactNode;
      search: Record<string, unknown>;
      to: string;
    }) => (
      <a
        {...props}
        href="/payer"
        onClick={(event) => {
          event.preventDefault();
          router.set(search);
        }}
      >
        {children}
      </a>
    ),
  };
});

vi.mock("@/components/json-editor-dialog", () => ({
  JsonEditorDialog: ({
    onSave,
    successToast,
    saving,
  }: {
    onSave: (data: unknown) => void;
    successToast?: boolean;
    saving?: boolean;
  }) => (
    <button
      type="button"
      data-saving={String(saving)}
      data-success-toast={String(successToast)}
      onClick={() => onSave(editedJson)}
    >
      save edit
    </button>
  ),
}));
let editedJson: unknown;
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const NPI = "http://hl7.org/fhir/sid/us-npi";
const npi = (value: string) => [{ system: NPI, value }];

let status: object;
let groups: Group[];
let resources: Record<string, object>;
/** Answers a write in place of the fake server, when set. */
let writeAnswer: (() => Response | Promise<Response>) | undefined;

const json = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), init);
const bundle = (found: object[]) =>
  json({
    resourceType: "Bundle",
    type: "searchset",
    total: found.length,
    entry: found.map((resource) => ({ resource })),
  });

function save(group: Group) {
  const stored = {
    ...group,
    meta: {
      ...group.meta,
      versionId: String(Number(group.meta?.versionId ?? 0) + 1),
    },
  };
  groups = [...groups.filter((entry) => entry.id !== stored.id), stored];
  return stored;
}

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url.startsWith("/auth/status")) return json(status);
  const { pathname, searchParams } = new URL(url, window.location.origin);
  const [, , type, id] = decodeURIComponent(pathname).split("/");
  if (init?.method === "PUT" || init?.method === "POST") {
    if (writeAnswer) return writeAnswer();
    const body = JSON.parse(String(init.body));
    return json(save(id ? body : { ...body, id: "g-new" }));
  }
  if (type === "Group") {
    if (id) return json(groups.find((entry) => entry.id === id));
    const payer = searchParams.get("managing-entity");
    return bundle(
      groups.filter(
        (entry) => !payer || entry.managingEntity?.reference === payer,
      ),
    );
  }
  if (id) {
    const found = resources[`${type}/${id}`];
    return found ? json(found) : new Response(null, { status: 404 });
  }
  const found = Object.entries(resources)
    .filter(([key]) => key.startsWith(`${type}/`))
    .filter(
      ([, value]) =>
        !searchParams.has("type") || (value as { payer?: boolean }).payer,
    )
    .map(([, value]) => value);
  if (searchParams.get("_include") !== "PractitionerRole:practitioner") {
    return bundle(found);
  }
  const linked = new Set(
    (found as PractitionerRole[]).flatMap(
      (role) =>
        resources[role.practitioner?.reference?.split("/_history/")[0] ?? ""] ??
        [],
    ),
  );
  return json({
    resourceType: "Bundle",
    type: "searchset",
    total: found.length,
    entry: [
      ...found.map((resource) => ({ resource })),
      ...[...linked].map((resource) => ({
        resource,
        search: { mode: "include" },
      })),
    ],
  });
});

function list(id: string, patient: string, provider: string): Group {
  return {
    ...newList("Organization/pay-1", patient, provider, new Date()),
    id,
    meta: { versionId: "1" },
  };
}

function renderPage() {
  const Page = Route.options.component as ComponentType;
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <Page />
    </QueryClientProvider>,
  );
}

const calls = (method: string) =>
  fetchMock.mock.calls.filter(([, init]) => init?.method === method);
const listSearches = () =>
  fetchMock.mock.calls.filter(([url]) => url.includes("/Group?"));
const sent = (method: "PUT" | "POST") => {
  const [url, init] = calls(method)[0];
  return {
    url,
    headers: new Headers(init?.headers),
    body: JSON.parse(String(init?.body)),
  };
};
const rowOf = (text: string) =>
  screen.getByText(text).closest("tr") as HTMLElement;
const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));

const ROLE = "Nora Stone (PractitionerRole/role-1)";

async function openList(id = "g-1") {
  router.set({ list: id });
  renderPage();
  return screen.findByRole("button", { name: `Deactivate ${ROLE}` });
}

describe("payer page", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    router.set({});
    fetchMock.mockClear();
    writeAnswer = undefined;
    Element.prototype.scrollIntoView = vi.fn();
    status = { offered: false, signedIn: false };
    groups = [list("g-1", "Patient/p-1", "PractitionerRole/role-1")];
    resources = {
      "Organization/pay-1": {
        resourceType: "Organization",
        id: "pay-1",
        payer: true,
        name: "Plan One",
        identifier: npi("1111111111"),
      },
      "Organization/pay-2": {
        resourceType: "Organization",
        id: "pay-2",
        payer: true,
        name: "Plan Two",
        identifier: npi("2222222222"),
      },
      "Organization/clinic": {
        resourceType: "Organization",
        id: "clinic",
        name: "River Clinic",
        identifier: npi("3333333333"),
      },
      "Patient/p-1": {
        resourceType: "Patient",
        id: "p-1",
        name: [{ family: "Roe", given: ["Sam"] }],
      },
      "Patient/p-2": {
        resourceType: "Patient",
        id: "p-2",
        name: [{ family: "Poe", given: ["Ann"] }],
      },
      "PractitionerRole/role-1": {
        resourceType: "PractitionerRole",
        id: "role-1",
        practitioner: { reference: "Practitioner/dr-1" },
        organization: { reference: "Organization/clinic" },
      },
      "Practitioner/dr-1": {
        resourceType: "Practitioner",
        id: "dr-1",
        name: [{ family: "Stone", given: ["Nora"] }],
        identifier: npi("4444444444"),
      },
      "Practitioner/dr-2": {
        resourceType: "Practitioner",
        id: "dr-2",
        name: [{ family: "Hill", given: ["Ben"] }],
        identifier: npi("5555555555"),
      },
    };
    vi.stubGlobal("fetch", fetchMock);
  });

  const token = {
    offered: true,
    signedIn: true,
    grant: "client_credentials",
    scenario: "payer",
    hl7B2b: {
      organization_id: "urn:oid:2.16.840.1.113883.4.6#1111111111",
    },
  };

  const NO_SINGLE_PAYER =
    "No single payer of this server has the NPI of the token. The server can hide lists from this token.";

  it("shows the payer of the token as text and searches its lists afresh", async () => {
    status = token;
    renderPage();

    expect(await screen.findByText("Sam Roe")).toBeInTheDocument();
    expect(screen.getByText("Plan One")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Payer" })).toBeNull();
    expect(screen.queryByText(NO_SINGLE_PAYER)).toBeNull();
    const [url, init] = listSearches()[0];
    const params = new URL(url).searchParams;
    expect(params.get("managing-entity")).toBe("Organization/pay-1");
    expect(params.get("_profile")).toBe(
      "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-treatment-relationship",
    );
    // Else a saved list moves to the end of the table
    expect(params.get("_sort")).toBe("_id");
    expect(new Headers(init?.headers).get("Cache-Control")).toBe("no-cache");
    expect(screen.getByRole("button", { name: "Create list" })).toBeEnabled();
  });

  it("starts an open server with All payers and no Create list", async () => {
    router.set({ list: "g-1" });
    renderPage();

    expect(await screen.findByText("Sam Roe")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Payer" })).toHaveTextContent(
      "All payers",
    );
    expect(await within(rowOf("g-1")).findByText("Plan One")).toBeVisible();
    expect(screen.queryByText(NO_SINGLE_PAYER)).toBeNull();
    expect(listSearches()[0][0]).not.toContain("managing-entity");
    expect(screen.getByRole("button", { name: "Create list" })).toBeDisabled();

    fireEvent.keyDown(screen.getByRole("combobox", { name: "Payer" }), {
      key: "Enter",
    });
    fireEvent.click(await screen.findByRole("option", { name: /Plan Two/ }));

    expect(
      await screen.findByText("No treatment relationship lists found."),
    ).toBeInTheDocument();
    // The selected list can belong to another payer
    expect(router.get()).toEqual({});
    expect(screen.getByRole("button", { name: "Create list" })).toBeEnabled();
  });

  it("shows a list with no member reference and no entity", async () => {
    groups = [
      {
        resourceType: "Group",
        id: "g-bare",
        type: "practitioner",
        actual: true,
        characteristic: [{}],
        member: [{}],
      } as unknown as Group,
    ];
    router.set({ list: "g-bare" });
    renderPage();

    expect(await screen.findByText("No member reference")).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "Remove member 1" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add provider" })).toBeEnabled();
    expect(screen.queryByText(/list inactive|list is inactive/)).toBeNull();
  });

  it("shows both names and each NPI of a PractitionerRole", async () => {
    (resources["Practitioner/dr-1"] as { identifier: object }).identifier = [
      ...npi("4444444444"),
      ...npi("6666666666"),
    ];
    await openList();

    const row = rowOf("PractitionerRole/role-1");
    await within(row).findByText("River Clinic", { exact: false });
    for (const text of [
      "Nora Stone",
      "4444444444, 6666666666",
      "3333333333",
      "active",
    ]) {
      expect(within(row).getByText(text, { exact: false })).toBeInTheDocument();
    }
  });

  it("shows a reference that cannot be read as it is, and reads no other host", async () => {
    groups = [
      list("g-1", "Patient/p-1", "https://other.example.org/Practitioner/x"),
    ];
    router.set({ list: "g-1" });
    renderPage();

    expect(
      await screen.findByText("https://other.example.org/Practitioner/x"),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([url]) => url.includes("other.example")),
    ).toBe(false);
  });

  it("deactivates with If-Match and shows the new state", async () => {
    await openList();
    expect(within(rowOf("g-1")).getByText("1")).toBeInTheDocument();
    click(`Deactivate ${ROLE}`);

    expect(
      await screen.findByRole("button", { name: `Activate ${ROLE}` }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(within(rowOf("g-1")).getByText("0")).toBeInTheDocument(),
    );
    const request = sent("PUT");
    expect(request.url).toMatch(/\/Group\/g-1$/);
    expect(request.headers.get("If-Match")).toBe('W/"1"');
    expect(request.body.member).toEqual([
      { entity: { reference: "PractitionerRole/role-1" }, inactive: true },
    ]);
  });

  it("removes the last provider and sends no If-Match with no version", async () => {
    delete groups[0].meta?.versionId;
    await openList();
    click(`Remove ${ROLE}`);

    expect(await screen.findByText("No provider.")).toBeInTheDocument();
    expect(sent("PUT").headers.has("If-Match")).toBe(false);
    expect(sent("PUT").body).not.toHaveProperty("member");
    expect(sent("PUT").body.quantity).toBe(0);
  });

  it.each([409, 412])(
    "shows the conflict of a %s and reads the list again",
    async (code) => {
      await openList();
      writeAnswer = () => {
        groups = [list("g-1", "Patient/p-1", "Practitioner/dr-2")];
        return new Response(null, { status: code });
      };
      click(`Deactivate ${ROLE}`);

      expect(await screen.findByRole("alert")).toHaveTextContent(String(code));
      expect(
        await screen.findByRole("button", {
          name: "Deactivate Ben Hill (Practitioner/dr-2)",
        }),
      ).toBeInTheDocument();
    },
  );

  it("turns off each write button while a save runs", async () => {
    status = token;
    await openList();
    writeAnswer = () => new Promise<Response>(() => {});
    click(`Deactivate ${ROLE}`);

    for (const name of [
      `Deactivate ${ROLE}`,
      `Remove ${ROLE}`,
      "Add provider",
      "Edit JSON",
      "Create list",
    ]) {
      await waitFor(() =>
        expect(screen.getByRole("button", { name })).toBeDisabled(),
      );
    }
  });

  it("sends the edited JSON as it is", async () => {
    await openList();
    editedJson = { resourceType: "Group", id: "g-1", quantity: 7 };
    click("Edit JSON");
    expect(screen.getByRole("button", { name: "save edit" })).toHaveAttribute(
      "data-success-toast",
      "false",
    );
    click("save edit");

    await waitFor(() => expect(calls("PUT")).toHaveLength(1));
    expect(sent("PUT").body).toEqual(editedJson);
    expect(sent("PUT").headers.get("If-Match")).toBe('W/"1"');
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "save edit" })).toBeNull(),
    );
  });

  it("adds a Practitioner from the picker", async () => {
    await openList();
    click("Add provider");
    fireEvent.mouseDown(
      await screen.findByRole("tab", { name: "Practitioner" }),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Add provider Practitioner/dr-2",
      }),
    );

    expect(
      await screen.findByRole("button", {
        name: "Deactivate Ben Hill (Practitioner/dr-2)",
      }),
    ).toBeInTheDocument();
    expect(sent("PUT").body.quantity).toBe(2);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sortOf("Practitioner")).toBe("family,given");
  });

  const sortOf = (type: string) =>
    fetchMock.mock.calls
      .map(([url]) => new URL(url, window.location.origin))
      .find(({ pathname }) => pathname.endsWith(`/${type}`))
      ?.searchParams.get("_sort");

  async function pickPatient(patient: string) {
    status = token;
    renderPage();
    await screen.findByText("Sam Roe");
    click("Create list");
    fireEvent.click(
      await screen.findByRole("button", { name: `Select patient ${patient}` }),
    );
  }

  /** Answers the read of the lists before a new one in place of the fake server. */
  async function withListRead(
    reply: () => Response | Promise<Response>,
    run: () => Promise<void>,
  ) {
    const answer = fetchMock.getMockImplementation() as typeof fetchMock;
    fetchMock.mockImplementation(async (url, init) =>
      url.includes("_count=100") && url.includes("/Group?")
        ? reply()
        : answer(url, init),
    );
    try {
      await run();
    } finally {
      fetchMock.mockImplementation(answer);
    }
  }

  async function createFor(patient: string) {
    await pickPatient(patient);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Create list PractitionerRole/role-1",
      }),
    );
  }

  it("creates a list and opens it", async () => {
    await createFor("Patient/p-2");

    expect(
      await screen.findByText(
        "Providers of Patient/p-2 for Organization/pay-1",
      ),
    ).toBeInTheDocument();
    expect(sent("POST").url).toMatch(/\/Group$/);
    expect(sent("POST").body).toEqual(
      newList(
        "Organization/pay-1",
        "Patient/p-2",
        "PractitionerRole/role-1",
        new Date(),
      ),
    );
    expect(router.get()).toEqual({ list: "g-new" });
    // A server that refuses _include must not remove the table
    expect(fetchMock.mock.calls.some(([url]) => url.includes("_include"))).toBe(
      false,
    );
  });

  it("opens the list that a member has when the member is picked", async () => {
    await pickPatient("Patient/p-1");

    expect(
      await screen.findByText(
        "Patient/p-1 already has a list of this payer. No list was created.",
      ),
    ).toBeInTheDocument();
    expect(router.get()).toEqual({ list: "g-1" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls("POST")).toHaveLength(0);
    expect(sortOf("Patient")).toBe("family,given");
    // The table reads with another page size
    const fresh = listSearches().find(([url]) => url.includes("_count=100"));
    expect(new Headers(fresh?.[1]?.headers).get("Cache-Control")).toBe(
      "no-cache",
    );
  });

  it("takes no second pick while the lists are read", async () => {
    await withListRead(
      () => new Promise<Response>(() => {}),
      async () => {
        await pickPatient("Patient/p-2");

        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "Select patient Patient/p-1" }),
          ).toBeDisabled(),
        );
        expect(
          within(screen.getByRole("dialog")).getByText("Loading..."),
        ).toBeInTheDocument();
      },
    );
  });

  it("shows a failed read of the lists and creates nothing", async () => {
    await withListRead(
      () => new Response(null, { status: 403 }),
      async () => {
        await pickPatient("Patient/p-2");

        const dialog = screen.getByRole("dialog");
        expect(await within(dialog).findByRole("alert")).toHaveTextContent(
          "403",
        );
        expect(
          screen.queryByRole("button", { name: /^Create list Practitioner/ }),
        ).toBeNull();
        expect(calls("POST")).toHaveLength(0);
      },
    );
  });

  it("does nothing with a read that ends after the dialog is closed", async () => {
    let finish = () => {};
    await withListRead(
      () =>
        new Promise<Response>((resolve) => {
          finish = () => resolve(bundle([groups[0]]));
        }),
      async () => {
        await pickPatient("Patient/p-1");
        click("Close");
        await act(async () => finish());

        expect(screen.queryByRole("dialog")).toBeNull();
        expect(router.get()).toEqual({});
        expect(screen.queryByRole("status")).toBeNull();
      },
    );
  });

  async function openEditor() {
    await openList();
    editedJson = { resourceType: "Group", id: "g-1", type: "wrong" };
    click("Edit JSON");
  }

  // The common report skips a 401, and the gate can stay open
  it.each([422, 401])(
    "keeps the editor open for a save refused with %s and reports it once",
    async (code) => {
      vi.mocked(toast.error).mockClear();
      await openEditor();
      writeAnswer = () => new Response(null, { status: code });
      click("save edit");

      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
      expect(vi.mocked(toast.error).mock.calls[0][0]).toContain(String(code));
      expect(
        screen.getByRole("button", { name: "save edit" }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  it("sends one save for two clicks, locks the editor while it runs, and unlocks it on a refusal", async () => {
    await openEditor();
    let answer: (response: Response) => void = () => {};
    writeAnswer = () =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      });
    const editor = screen.getByRole("button", { name: "save edit" });
    expect(editor).toHaveAttribute("data-saving", "false");
    click("save edit");
    click("save edit");

    await waitFor(() => expect(editor).toHaveAttribute("data-saving", "true"));
    await waitFor(() => expect(calls("PUT")).toHaveLength(1));
    await act(async () => answer(new Response(null, { status: 422 })));

    await waitFor(() => expect(editor).toHaveAttribute("data-saving", "false"));
    expect(editor).toBeInTheDocument();
    expect(calls("PUT")).toHaveLength(1);
  });

  const role = (practitioner?: string, organization?: string) => ({
    resourceType: "PractitionerRole",
    id: "role-2",
    ...(practitioner && { practitioner: { reference: practitioner } }),
    ...(organization && { organization: { reference: organization } }),
  });
  const practitioner = (...values: string[]) => ({
    resourceType: "Practitioner",
    id: "dr-3",
    identifier: values.flatMap(npi),
  });

  async function openPicker(tab: "PractitionerRole" | "Practitioner") {
    click("Add provider");
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.mouseDown(dialog.getByRole("tab", { name: tab }));
    return dialog;
  }

  async function expectRow(reference: string, listed: boolean) {
    const [type] = reference.split("/");
    const dialog = await openPicker(type as "Practitioner");
    const cell = await dialog.findByText(reference, { selector: "span" });
    const row = within(cell.closest("tr") as HTMLElement);
    if (listed) {
      expect(await row.findByText("In the list")).toBeInTheDocument();
      expect(row.queryByRole("button")).toBeNull();
    } else {
      await waitFor(() => expect(row.getByRole("button")).toBeEnabled());
      expect(row.queryByText("In the list")).toBeNull();
    }
  }

  const ROLE_1 = "PractitionerRole/role-1";
  it.each([
    ["the clinician of a listed role", ROLE_1, "Practitioner/dr-1", true],
    [
      "another role of the clinician at the organization",
      ROLE_1,
      "PractitionerRole/role-2",
      true,
      role("Practitioner/dr-1", "Organization/clinic/_history/2"),
    ],
    [
      "a role of the clinician with no organization",
      ROLE_1,
      "PractitionerRole/role-2",
      true,
      role("Practitioner/dr-1"),
    ],
    [
      "a role of the clinician at another organization",
      ROLE_1,
      "PractitionerRole/role-2",
      false,
      role("Practitioner/dr-1", "Organization/pay-2"),
    ],
    [
      "a role of another clinician",
      ROLE_1,
      "PractitionerRole/role-2",
      false,
      role("Practitioner/dr-2", "Organization/clinic"),
    ],
    ["a role of a listed Practitioner", "Practitioner/dr-1", ROLE_1, false],
    [
      "a role with no clinician",
      ROLE_1,
      "PractitionerRole/role-2",
      false,
      role(undefined, "Organization/clinic"),
    ],
    [
      "a Practitioner with no NPI",
      ROLE_1,
      "Practitioner/dr-3",
      false,
      practitioner(),
    ],
    [
      "a Practitioner with one more NPI",
      ROLE_1,
      "Practitioner/dr-3",
      false,
      practitioner("4444444444", "6666666666"),
    ],
    [
      "a role with a versioned clinician reference",
      ROLE_1,
      "PractitionerRole/role-2",
      true,
      role("Practitioner/dr-1/_history/2", "Organization/clinic"),
    ],
    [
      "a Practitioner with the NPI of a listed Practitioner",
      "Practitioner/dr-1",
      "Practitioner/dr-3",
      true,
      practitioner("4444444444"),
    ],
    [
      "a role at the organization of a listed versioned reference",
      "PractitionerRole/role-2",
      ROLE_1,
      true,
      role("Practitioner/dr-1", "Organization/clinic/_history/3"),
    ],
  ])("marks by NPI: %s", async (_name, entry, row, listed, extra?) => {
    if (extra) resources[`${extra.resourceType}/${extra.id}`] = extra;
    groups = [list("g-1", "Patient/p-1", entry)];
    router.set({ list: "g-1" });
    renderPage();
    await screen.findByRole("button", { name: /^Deactivate Nora Stone/ });

    await expectRow(row, listed);
  });

  it("marks the clinician of an inactive role", async () => {
    groups[0].member = [{ entity: { reference: ROLE_1 }, inactive: true }];
    router.set({ list: "g-1" });
    renderPage();
    await screen.findByRole("button", { name: `Activate ${ROLE}` });

    await expectRow("Practitioner/dr-1", true);
  });

  it("reads a listed provider no more for the picker", async () => {
    const reads = () =>
      [ROLE_1, "Practitioner/dr-1"].map(
        (path) =>
          fetchMock.mock.calls.filter(([url]) => url.endsWith(`/${path}`))
            .length,
      );
    await openList();
    await expectRow(ROLE_1, true);
    await screen.findAllByText("Nora Stone");
    await act(async () => {});

    // The second read of dr-1 is the one of the name in the picker
    expect(reads()).toEqual([1, 2]);
  });

  it.each([ROLE_1, "Practitioner/dr-1"])(
    "turns off the picker buttons while %s of the list is read",
    async (path) => {
      resources["PractitionerRole/role-2"] = role("Practitioner/dr-2");
      const answer = fetchMock.getMockImplementation() as typeof fetchMock;
      fetchMock.mockImplementation((url, init) =>
        url.endsWith(`/${path}`)
          ? new Promise<Response>(() => {})
          : answer(url, init),
      );
      try {
        router.set({ list: "g-1" });
        renderPage();
        await screen.findByRole("button", { name: "Add provider" });
        const dialog = await openPicker("PractitionerRole");
        const button = (reference: string) =>
          dialog.findByRole("button", { name: `Add provider ${reference}` });
        expect(await button("PractitionerRole/role-2")).toBeDisabled();

        fireEvent.mouseDown(dialog.getByRole("tab", { name: "Practitioner" }));
        expect(await button("Practitioner/dr-2")).toBeDisabled();
      } finally {
        fetchMock.mockImplementation(answer);
      }
    },
  );

  it("marks a list entry that cannot be read by its reference only", async () => {
    resources["PractitionerRole/role-2"] = role("Practitioner/dr-1");
    const answer = fetchMock.getMockImplementation() as typeof fetchMock;
    fetchMock.mockImplementation(async (url, init) =>
      url.endsWith(`/${ROLE_1}`)
        ? new Response(null, { status: 404 })
        : answer(url, init),
    );
    try {
      router.set({ list: "g-1" });
      renderPage();
      await screen.findByRole("button", { name: "Add provider" });

      await expectRow(ROLE_1, true);
      const other = screen.getByRole("button", {
        name: "Add provider PractitionerRole/role-2",
      });
      await waitFor(() => expect(other).toBeEnabled());
    } finally {
      fetchMock.mockImplementation(answer);
    }
  });

  it("reads a clinician of two list entries with no warning", async () => {
    const warn = vi.spyOn(console, "warn");
    resources["PractitionerRole/role-2"] = role("Practitioner/dr-1");
    groups[0].member = [ROLE_1, "PractitionerRole/role-2"].map((reference) => ({
      entity: { reference },
    }));
    router.set({ list: "g-1" });
    renderPage();
    await screen.findByRole("button", { name: "Add provider" });
    await expectRow("Practitioner/dr-1", true);

    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("saves the edit against the version that the editor opened", async () => {
    await openEditor();
    groups = [
      {
        ...list("g-1", "Patient/p-1", "Practitioner/dr-2"),
        meta: { versionId: "2" },
      },
    ];
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    // The page behind the editor holds the new version
    await screen.findByRole("button", {
      name: "Deactivate Ben Hill (Practitioner/dr-2)",
      hidden: true,
    });
    click("save edit");

    await waitFor(() => expect(calls("PUT")).toHaveLength(1));
    expect(sent("PUT").headers.get("If-Match")).toBe('W/"1"');
    focusManager.setFocused(undefined);
  });

  it("keeps the write buttons off until the new version is read", async () => {
    await openList();
    const answer = fetchMock.getMockImplementation() as typeof fetchMock;
    fetchMock.mockImplementation((url, init) =>
      url.endsWith("/Group/g-1") && init?.method !== "PUT"
        ? new Promise<Response>(() => {})
        : answer(url, init),
    );
    try {
      click(`Deactivate ${ROLE}`);
      await waitFor(() => expect(calls("PUT")).toHaveLength(1));
      await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

      expect(
        screen.getByRole("button", { name: "Add provider" }),
      ).toBeDisabled();
    } finally {
      fetchMock.mockImplementation(answer);
    }
  });

  it("gives the select and says why when two payers have the NPI of the token", async () => {
    status = token;
    (resources["Organization/pay-2"] as { identifier: object }).identifier =
      npi("1111111111");
    renderPage();

    expect(
      await screen.findByRole("combobox", { name: "Payer" }),
    ).toBeInTheDocument();
    expect(await screen.findByText(NO_SINGLE_PAYER)).toBeInTheDocument();
  });

  it("says so for a token whose organization_id is no NPI", async () => {
    status = {
      ...token,
      hl7B2b: { organization_id: "https://plan.example.org" },
    };
    renderPage();

    expect(await screen.findByText(NO_SINGLE_PAYER)).toBeInTheDocument();
  });

  it("finds a list whose member reference is absolute", async () => {
    groups = [
      list(
        "g-1",
        "https://other.example.org/fhir/Patient/p-1",
        "PractitionerRole/role-1",
      ),
    ];
    status = token;
    renderPage();
    await screen.findByRole("link", { name: "g-1" });
    click("Create list");
    fireEvent.click(
      await screen.findByRole("button", { name: "Select patient Patient/p-1" }),
    );

    expect(
      await screen.findByText(
        "Patient/p-1 already has a list of this payer. No list was created.",
      ),
    ).toBeInTheDocument();
  });

  it("says that a list with active false does not count", async () => {
    groups = [{ ...groups[0], active: false }];
    await openList();

    expect(within(rowOf("g-1")).getByText("1, list inactive")).toBeVisible();
    expect(
      screen.getByText(
        "The list is inactive (Group.active is false), so the match ignores it.",
      ),
    ).toBeInTheDocument();
  });

  it("takes the id of a new list from Location before the body", async () => {
    writeAnswer = () => {
      save(list("g-new", "Patient/p-2", "PractitionerRole/role-1"));
      return json(
        { resourceType: "OperationOutcome", id: "outcome", issue: [] },
        {
          status: 201,
          headers: { Location: "https://x/fhir/Group/g-new/_history/1" },
        },
      );
    };
    await createFor("Patient/p-2");

    await waitFor(() => expect(router.get()).toEqual({ list: "g-new" }));
  });
});
