import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_B2B_OBJECT } from "@/lib/b2b-token";
import {
  type B2bScenario,
  getStoredB2bFields,
  setStoredB2bFields,
} from "@/lib/sign-in";
import { B2bTokenForm } from "./b2b-token-form";

vi.mock("@/components/code-view", () => ({
  CodeView: ({ value, label }: { value: string; label: string }) => (
    <section aria-label={label}>{value}</section>
  ),
}));

let editedJson: unknown = {};
let saveAnswer: unknown;

vi.mock("@/components/json-editor-dialog", () => ({
  JsonEditorDialog: ({ onSave }: { onSave: (data: unknown) => unknown }) => (
    <button
      type="button"
      onClick={() => {
        saveAnswer = onSave(editedJson);
      }}
    >
      save edit
    </button>
  ),
}));

const offer = {
  offered: true,
  tokenEndpoint: "https://auth.example.org/token",
  registrationEndpoint: "https://auth.example.org/register",
  clientUri: "https://app.example.org/b2b",
};

const PURPOSE = "urn:oid:2.16.840.1.113883.5.8#TREAT";
const people = {
  practitioners: [
    { id: "pr-0", name: "Unlinked Person", npi: "1234567800" },
    {
      id: "pr-1",
      name: "Jane Doe",
      npi: "1234567893",
      organization: "org-2",
    },
    { id: "pr-2", name: "No Npi", organization: "org-3" },
    {
      id: "pr-3",
      name: "Second Jane",
      npi: "1234567894",
      organization: "org-2",
    },
  ],
  patients: [{ id: "pa-1", name: "Sam Roe" }],
  organizations: [
    { id: "org-1", name: "Some Clinic", npi: "1234567801" },
    { id: "org-2", name: "Other Clinic", npi: "1234567802" },
    { id: "org-3", name: "Third Clinic", npi: "1234567803" },
  ],
};
const defaults = {
  version: "1",
  organization_id: "urn:oid:2.16.840.1.113883.4.6#1234567802",
  organization_name: "Other Clinic",
  subject_id: "urn:oid:2.16.840.1.113883.4.6#1234567893",
  subject_name: "Jane Doe",
  purpose_of_use: [PURPOSE],
};

let answer: () => Response;
let peopleAnswer: () => Response;
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
  async (url) =>
    url === "/auth/b2b"
      ? answer()
      : url === "/auth/people"
        ? peopleAnswer()
        : new Response(JSON.stringify({})),
);
const assign = vi.fn();

function renderForm(
  withPeople = false,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  scenario: B2bScenario = "provider",
) {
  return render(
    <QueryClientProvider client={client}>
      <B2bTokenForm
        server="/fhir"
        scenario={scenario}
        offer={offer}
        withPeople={withPeople}
      />
    </QueryClientProvider>,
  );
}

function sentBody() {
  const call = fetchMock.mock.calls.find(([url]) => url === "/auth/b2b");
  expect(call).toBeDefined();
  return JSON.parse(String(call?.[1]?.body));
}

function shownObject() {
  return JSON.parse(screen.getByLabelText("hl7-b2b object").textContent ?? "");
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

const request = () =>
  fireEvent.click(screen.getByRole("button", { name: "Request token" }));

describe("B2bTokenForm", () => {
  beforeEach(() => {
    localStorage.clear();
    fetchMock.mockClear();
    peopleAnswer = () => new Response(JSON.stringify(people));
    assign.mockClear();
    answer = () =>
      new Response(
        JSON.stringify({
          scope: "system/Group.rs",
          expiresAt: "2030-01-01T00:00:00Z",
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("location", { ...window.location, assign });
  });

  it("shows the fields at start when there are no people", () => {
    renderForm();

    expect(
      screen.getByRole("button", { name: "Hide the hl7-b2b object" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("organization_id")).toBeInTheDocument();
  });

  it("starts with the default scope, version 1 and the default purpose", () => {
    renderForm();

    expect(screen.getByLabelText("Scopes")).toHaveValue("system/*.rs");
    expect(screen.getByLabelText("version")).toHaveValue("1");
    expect(shownObject()).toEqual(DEFAULT_B2B_OBJECT);
    expect(screen.getByLabelText("organization_id")).toHaveAttribute(
      "placeholder",
      "urn:oid:2.16.840.1.113883.4.6#...",
    );
  });

  it("sends the object from the fields with the endpoints of the offer", async () => {
    renderForm();
    type("organization_id", "org-1");
    type("subject_name", "A Name");
    type("purpose_of_use", "a#1, b#2");
    request();

    await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
    expect(sentBody()).toEqual({
      server: "/fhir",
      scenario: "provider",
      scope: "system/*.rs",
      tokenEndpoint: offer.tokenEndpoint,
      registrationEndpoint: offer.registrationEndpoint,
      hl7B2b: {
        version: "1",
        organization_id: "org-1",
        subject_name: "A Name",
        purpose_of_use: ["a#1", "b#2"],
      },
    });
    expect(
      new Headers(fetchMock.mock.calls[0][1]?.headers).get("X-App-Request"),
    ).toBe("1");
  });

  it("shows a field edit in the JSON view and a JSON edit in the field", () => {
    renderForm();
    type("organization_id", "org-1");
    expect(shownObject()).toEqual({
      ...DEFAULT_B2B_OBJECT,
      organization_id: "org-1",
    });

    editedJson = { version: "1", organization_id: "org-2" };
    fireEvent.click(screen.getByRole("button", { name: "Edit JSON" }));
    fireEvent.click(screen.getByRole("button", { name: "save edit" }));
    expect(screen.getByLabelText("organization_id")).toHaveValue("org-2");
  });

  it("keeps the order of the members after an edit", () => {
    renderForm();
    type("organization_id", "org-1");
    type("version", "2");

    expect(Object.keys(shownObject())).toEqual([
      "version",
      "purpose_of_use",
      "organization_id",
    ]);
  });

  it("keeps the values of two servers apart", async () => {
    const first = renderForm();
    type("organization_id", "org-1");
    request();
    await waitFor(() => expect(assign).toHaveBeenCalled());
    first.unmount();

    expect(getStoredB2bFields("/fhir", "provider").hl7B2b).toMatchObject({
      organization_id: "org-1",
    });
    expect(getStoredB2bFields("/other", "provider").hl7B2b).toBeUndefined();
  });

  it("keeps the comma that the tester types in the purpose list", () => {
    renderForm();
    type("purpose_of_use", "a#1,");

    expect(screen.getByLabelText("purpose_of_use")).toHaveValue("a#1,");
  });

  it("keeps the other members when a field is cleared", async () => {
    renderForm();
    type("version", "");
    request();

    await waitFor(() =>
      expect(sentBody().hl7B2b).toEqual({ purpose_of_use: [PURPOSE] }),
    );
  });

  it("sends no object when the check box is off", async () => {
    renderForm();
    fireEvent.click(screen.getByLabelText("Send the hl7-b2b object"));
    request();

    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(sentBody()).not.toHaveProperty("hl7B2b");
  });

  it("sends an object with a wrong member from the JSON editor", async () => {
    editedJson = { version: 2, organization_id: 7, extra: true };
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Edit JSON" }));
    fireEvent.click(screen.getByRole("button", { name: "save edit" }));
    expect(
      screen.getByText(
        "The object has a member that these fields cannot show.",
        {
          exact: false,
        },
      ),
    ).toBeInTheDocument();
    request();

    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(sentBody().hl7B2b).toEqual(editedJson);
  });

  it("does not take JSON that is not an object", () => {
    editedJson = ["x"];
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Edit JSON" }));
    fireEvent.click(screen.getByRole("button", { name: "save edit" }));

    expect(shownObject()).toEqual(DEFAULT_B2B_OBJECT);
    expect(saveAnswer).toBe(false);
  });

  it("shows the text of a refusal as it is and loads no page", async () => {
    answer = () =>
      new Response("The token endpoint answered with an error: invalid_scope", {
        status: 502,
      });
    renderForm();
    request();

    expect(
      await screen.findByText(
        "The token endpoint answered with an error: invalid_scope",
      ),
    ).toHaveAttribute("role", "alert");
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Request token" })).toBeEnabled();
  });

  it("shows the granted scope and the end time, then loads the start page", async () => {
    renderForm();
    request();

    expect(await screen.findByText("system/Group.rs")).toBeInTheDocument();
    expect(screen.getByText("Expires:")).toBeInTheDocument();
    expect(assign).toHaveBeenCalledWith("/");
  });

  it("keeps the values for the server and shows them again", async () => {
    const first = renderForm();
    type("Scopes", "system/Group.rs");
    type("organization_id", "org-1");
    request();
    await waitFor(() => expect(assign).toHaveBeenCalled());
    first.unmount();

    expect(getStoredB2bFields("/fhir", "provider").scope).toBe(
      "system/Group.rs",
    );
    renderForm();
    expect(screen.getByLabelText("Scopes")).toHaveValue("system/Group.rs");
    expect(screen.getByLabelText("organization_id")).toHaveValue("org-1");
  });

  describe("with the people of the server", () => {
    /** `reveal` false leaves the block as it started, so a test can assert the start state. */
    async function open(withPeople = true, reveal = true) {
      renderForm(withPeople);
      await screen.findByRole("button", { name: "Request token" });
      if (withPeople && reveal) {
        showObject();
      }
    }

    function showObject() {
      const toggle = screen.queryByRole("button", {
        name: "Show the hl7-b2b object",
      });
      if (toggle) fireEvent.click(toggle);
    }

    const requester = () => screen.getByRole("combobox", { name: "Requester" });

    async function openOptions() {
      fireEvent.keyDown(requester(), { key: "Enter" });
      return screen.findAllByRole("option");
    }

    async function choose(option: RegExp) {
      await openOptions();
      fireEvent.click(await screen.findByRole("option", { name: option }));
    }

    beforeEach(() => {
      Element.prototype.scrollIntoView = vi.fn();
    });

    it("hides the fields and the JSON view at start", async () => {
      renderForm(true);
      const toggle = await screen.findByRole("button", {
        name: "Show the hl7-b2b object",
      });

      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByLabelText("organization_id")).toBeNull();
      expect(screen.queryByLabelText("hl7-b2b object")).toBeNull();
      expect(screen.getByLabelText("Scopes")).toBeInTheDocument();
      expect(requester()).toBeInTheDocument();
    });

    it("shows both on one click and hides both on a second", async () => {
      renderForm(true);
      fireEvent.click(
        await screen.findByRole("button", { name: "Show the hl7-b2b object" }),
      );
      expect(screen.getByLabelText("organization_id")).toBeInTheDocument();
      expect(screen.getByLabelText("hl7-b2b object")).toBeInTheDocument();

      fireEvent.click(
        screen.getByRole("button", { name: "Hide the hl7-b2b object" }),
      );
      expect(screen.queryByLabelText("organization_id")).toBeNull();
      expect(screen.queryByLabelText("hl7-b2b object")).toBeNull();
    });

    it("sends the complete default object while the block is hidden", async () => {
      renderForm(true);
      await screen.findByRole("button", { name: "Show the hl7-b2b object" });
      request();

      await waitFor(() => expect(assign).toHaveBeenCalled());
      expect(sentBody().hl7B2b).toEqual(defaults);
    });

    it("shows the block at start when the stored organization_id matches no listed organization", async () => {
      setStoredB2bFields("/fhir", "provider", {
        scope: "system/*.rs",
        sendObject: true,
        hl7B2b: { version: "1", organization_id: "x#1" },
      });
      renderForm(true);

      expect(
        await screen.findByRole("button", { name: "Hide the hl7-b2b object" }),
      ).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByLabelText("organization_id")).toBeInTheDocument();
    });

    describe("start state of the block for a stored object", () => {
      const org1 = {
        organization_id: "urn:oid:2.16.840.1.113883.4.6#1234567801",
        organization_name: "Some Clinic",
      };

      async function startWith(hl7B2b: Record<string, unknown>) {
        setStoredB2bFields("/fhir", "provider", {
          scope: "system/*.rs",
          sendObject: true,
          hl7B2b,
        });
        renderForm(true);
        await screen.findByRole("button", { name: /the hl7-b2b object$/ });
      }

      it.each([
        ["another purpose_of_use", { purpose_of_use: ["x#1"] }],
        ["a subject_role", { purpose_of_use: [PURPOSE], subject_role: "r#1" }],
        ["an extra member", { purpose_of_use: [PURPOSE], extra: "1" }],
      ])("starts shown with %s", async (_name, extra) => {
        await startWith({ version: "1", ...org1, ...extra });

        expect(
          screen.getByRole("button", { name: "Hide the hl7-b2b object" }),
        ).toHaveAttribute("aria-expanded", "true");
      });

      it("starts hidden for an Organization with no subject", async () => {
        await startWith({
          version: "1",
          ...org1,
          purpose_of_use: [PURPOSE],
        });

        expect(
          screen.getByRole("button", { name: "Show the hl7-b2b object" }),
        ).toHaveAttribute("aria-expanded", "false");
      });
    });

    it("shows the block at start when the answer has no organizations", async () => {
      peopleAnswer = () =>
        new Response(JSON.stringify({ practitioners: [], patients: [] }));
      renderForm(true);

      expect(
        await screen.findByRole("button", { name: "Hide the hl7-b2b object" }),
      ).toBeInTheDocument();
    });

    it("starts from the defaults and sends the complete object", async () => {
      await open();

      expect(shownObject()).toEqual(defaults);
      request();
      await waitFor(() => expect(assign).toHaveBeenCalled());
      expect(sentBody().hl7B2b).toEqual(defaults);
    });

    it("lists the members in the order of the form", async () => {
      await open();

      expect(Object.keys(shownObject())).toEqual(Object.keys(defaults));
    });

    it("starts from the defaults when the stored object has no organization_id", async () => {
      setStoredB2bFields("/fhir", "provider", {
        scope: "system/*.rs",
        sendObject: true,
        hl7B2b: { version: "1" },
      });
      await open(true, false);

      expect(
        screen.getByRole("button", { name: "Show the hl7-b2b object" }),
      ).toHaveAttribute("aria-expanded", "false");
      showObject();
      expect(shownObject()).toEqual(defaults);
    });

    it("keeps a stored object with an organization_id and shows Other value", async () => {
      const stored = { version: "1", organization_id: "x#1" };
      setStoredB2bFields("/fhir", "provider", {
        scope: "system/*.rs",
        sendObject: true,
        hl7B2b: stored,
      });
      await open();

      expect(shownObject()).toEqual(stored);
      expect(requester()).toHaveTextContent("Other value");
    });

    it("shows the option that the members give", async () => {
      await open();

      expect(requester()).toHaveTextContent("Other Clinic");
      expect(requester()).toHaveTextContent("Jane Doe");
    });

    it("lists the pairs in organization order, an Organization alone, and no unlinked Practitioner", async () => {
      await open();
      const texts = (await openOptions()).map((option) => option.textContent);

      expect(texts).toHaveLength(4);
      expect(texts[0]).toMatch(/Organization\/org-1.*No practitioner/);
      expect(texts[1]).toMatch(/Organization\/org-2.*Practitioner\/pr-1/);
      expect(texts[2]).toMatch(/Organization\/org-2.*Practitioner\/pr-3/);
      expect(texts[3]).toMatch(/Organization\/org-3.*Practitioner\/pr-2/);
      expect(texts.join("")).not.toContain("pr-0");
    });

    it("takes the pair of a linked Practitioner that is not the first of the list", async () => {
      await open();

      expect(shownObject()).toMatchObject({
        organization_name: "Other Clinic",
        subject_name: "Jane Doe",
      });
    });

    it("takes the first Organization and no subject when no Practitioner is linked", async () => {
      peopleAnswer = () =>
        new Response(
          JSON.stringify({
            ...people,
            practitioners: [people.practitioners[0]],
          }),
        );
      await open();

      expect(shownObject()).toEqual({
        version: "1",
        organization_id: "urn:oid:2.16.840.1.113883.4.6#1234567801",
        organization_name: "Some Clinic",
        purpose_of_use: [PURPOSE],
      });
    });

    it("writes the organization and the subject of a chosen pair", async () => {
      await open();
      await choose(/Third Clinic.*Practitioner\/pr-2/);

      expect(shownObject()).toMatchObject({
        organization_id: "urn:oid:2.16.840.1.113883.4.6#1234567803",
        organization_name: "Third Clinic",
        subject_name: "No Npi",
      });
      expect(shownObject()).not.toHaveProperty("subject_id");
      expect(screen.getByLabelText("organization_name")).toHaveValue(
        "Third Clinic",
      );
    });

    it("gives a second option for a second linked Practitioner", async () => {
      await open();
      await choose(/Other Clinic.*Practitioner\/pr-3/);

      expect(shownObject()).toMatchObject({
        subject_id: "urn:oid:2.16.840.1.113883.4.6#1234567894",
        subject_name: "Second Jane",
      });
    });

    it("removes the subject members for an Organization with no Practitioner", async () => {
      await open();
      await choose(/Some Clinic.*No practitioner/);

      expect(shownObject()).toMatchObject({ organization_name: "Some Clinic" });
      expect(shownObject()).not.toHaveProperty("subject_id");
      expect(shownObject()).not.toHaveProperty("subject_name");
      expect(requester()).toHaveTextContent("No practitioner");
    });

    it("removes subject_role with the subject members for an Organization with no Practitioner", async () => {
      setStoredB2bFields("/fhir", "provider", {
        scope: "system/*.rs",
        sendObject: true,
        hl7B2b: { ...defaults, subject_role: "r#1", extra: "1" },
      });
      await open();
      await choose(/Some Clinic.*No practitioner/);

      const object = shownObject();
      expect(object).not.toHaveProperty("subject_id");
      expect(object).not.toHaveProperty("subject_name");
      expect(object).not.toHaveProperty("subject_role");
      expect(object).toMatchObject({
        version: "1",
        purpose_of_use: [PURPOSE],
        extra: "1",
      });
    });

    it("keeps subject_role and an extra member when a pair is chosen", async () => {
      setStoredB2bFields("/fhir", "provider", {
        scope: "system/*.rs",
        sendObject: true,
        hl7B2b: { ...defaults, subject_role: "r#1", extra: "1" },
      });
      await open();
      await choose(/Other Clinic.*Practitioner\/pr-3/);

      expect(shownObject()).toMatchObject({
        subject_name: "Second Jane",
        subject_role: "r#1",
        extra: "1",
      });
      expect(requester()).toHaveTextContent("Second Jane");
    });

    it("separates the two lines of an option in its text", async () => {
      await open();
      const [first] = await openOptions();

      expect(first.textContent).toMatch(/Organization\/org-1 No practitioner/);
    });

    it("shows Other value and the block for a listed Organization with an unlinked Practitioner", async () => {
      setStoredB2bFields("/fhir", "provider", {
        scope: "system/*.rs",
        sendObject: true,
        hl7B2b: {
          version: "1",
          organization_id: "urn:oid:2.16.840.1.113883.4.6#1234567801",
          organization_name: "Some Clinic",
          subject_id: "urn:oid:2.16.840.1.113883.4.6#1234567800",
          subject_name: "Unlinked Person",
          purpose_of_use: [PURPOSE],
        },
      });
      await open(true, false);

      expect(
        screen.getByRole("button", { name: "Hide the hl7-b2b object" }),
      ).toHaveAttribute("aria-expanded", "true");
      expect(requester()).toHaveTextContent("Other value");
    });

    it("starts hidden with the option selected for a stored non-default option", async () => {
      setStoredB2bFields("/fhir", "provider", {
        scope: "system/*.rs",
        sendObject: true,
        hl7B2b: {
          version: "1",
          organization_id: "urn:oid:2.16.840.1.113883.4.6#1234567803",
          organization_name: "Third Clinic",
          subject_name: "No Npi",
          purpose_of_use: [PURPOSE],
        },
      });
      await open(true, false);

      expect(
        screen.getByRole("button", { name: "Show the hl7-b2b object" }),
      ).toHaveAttribute("aria-expanded", "false");
      expect(requester()).toHaveTextContent("Third Clinic");
    });

    it("shows Other value when a field no longer matches an entry", async () => {
      await open();
      type("organization_name", "Changed");

      expect(requester()).toHaveTextContent("Other value");
    });

    it("shows no Requester select when the answer has no organizations", async () => {
      peopleAnswer = () =>
        new Response(
          JSON.stringify({ practitioners: people.practitioners, patients: [] }),
        );
      await open();

      expect(screen.queryByRole("combobox")).toBeNull();
      expect(shownObject()).toEqual(DEFAULT_B2B_OBJECT);
    });

    it("shows the manual form and the error line when the read fails", async () => {
      peopleAnswer = () => new Response(null, { status: 500 });
      await open(true, false);

      expect(
        screen.getByRole("button", { name: "Hide the hl7-b2b object" }),
      ).toHaveAttribute("aria-expanded", "true");
      expect(
        screen.getByText("The app could not read the people of this server."),
      ).toBeInTheDocument();
      expect(shownObject()).toEqual(DEFAULT_B2B_OBJECT);
    });

    it("ignores cached people of another server", () => {
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      client.setQueryData(["auth", "people"], people);
      renderForm(false, client);

      expect(screen.queryByRole("combobox")).toBeNull();
      expect(shownObject()).toEqual(DEFAULT_B2B_OBJECT);
    });

    it("shows no error line when a later read fails after a successful read", async () => {
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      renderForm(true, client);
      await screen.findByRole("button", { name: "Request token" });
      peopleAnswer = () => new Response(null, { status: 500 });
      await client.refetchQueries({ queryKey: ["auth", "people"] });
      await waitFor(() =>
        expect(client.getQueryState(["auth", "people"])?.status).toBe("error"),
      );
      // The error state must be rendered before the assertions
      await act(async () => {});

      expect(
        screen.queryByText("The app could not read the people of this server."),
      ).toBeNull();
      expect(screen.getAllByRole("combobox")).toHaveLength(1);
    });

    it("reads no people and shows no select for another server", async () => {
      await open(false);

      expect(fetchMock.mock.calls.some(([url]) => url === "/auth/people")).toBe(
        false,
      );
      expect(screen.queryByRole("combobox")).toBeNull();
    });
  });

  describe("for a payer", () => {
    const payers = [
      { id: "pay-2", name: "Second Plan", npi: "1234567805" },
      { id: "pay-1", name: "First Plan", npi: "1234567804" },
    ];
    const payerObject = {
      version: "1",
      organization_id: "urn:oid:2.16.840.1.113883.4.6#1234567805",
      organization_name: "Second Plan",
      purpose_of_use: [PURPOSE],
    };
    const openPayer = async () => {
      renderForm(true, undefined, "payer");
      await screen.findByRole("button", { name: "Request token" });
    };

    beforeEach(() => {
      Element.prototype.scrollIntoView = vi.fn();
      peopleAnswer = () => new Response(JSON.stringify({ ...people, payers }));
    });

    it("sends the payer scenario with the complete object of the first payer", async () => {
      await openPayer();
      request();

      await waitFor(() => expect(assign).toHaveBeenCalled());
      expect(sentBody()).toMatchObject({
        scenario: "payer",
        scope:
          "system/Group.cruds system/Patient.rs system/Practitioner.rs system/PractitionerRole.rs system/Organization.rs",
      });
      expect(sentBody().hl7B2b).toEqual(payerObject);
    });

    it("lists the payers under Payer with no practitioner line", async () => {
      await openPayer();
      fireEvent.keyDown(screen.getByRole("combobox", { name: "Payer" }), {
        key: "Enter",
      });
      const texts = (await screen.findAllByRole("option")).map(
        (option) => option.textContent,
      );

      expect(texts).toEqual([
        "Second Plan Organization/pay-2 ",
        "First Plan Organization/pay-1 ",
      ]);
    });

    it("keeps its stored fields apart from the provider card", async () => {
      await openPayer();
      fireEvent.change(screen.getByLabelText("Scopes"), {
        target: { value: "system/Group.rs" },
      });
      request();
      await waitFor(() => expect(assign).toHaveBeenCalled());

      expect(getStoredB2bFields("/fhir", "payer").scope).toBe(
        "system/Group.rs",
      );
      expect(getStoredB2bFields("/fhir", "provider")).toEqual({
        scope: "system/*.rs",
        sendObject: true,
        hl7B2b: undefined,
      });
      expect(
        Object.keys(
          JSON.parse(localStorage.getItem("fhir-b2b-token-payer") ?? "{}"),
        ),
      ).toEqual(["/fhir"]);
      expect(localStorage.getItem("fhir-b2b-token")).toBeNull();
    });

    it("has no options and takes typed values with no payers in the answer", async () => {
      peopleAnswer = () => new Response(JSON.stringify(people));
      await openPayer();
      expect(screen.queryByRole("combobox")).toBeNull();
      type("organization_id", "org-1");
      request();

      await waitFor(() => expect(assign).toHaveBeenCalled());
      expect(sentBody().hl7B2b).toMatchObject({ organization_id: "org-1" });
    });
  });
});
