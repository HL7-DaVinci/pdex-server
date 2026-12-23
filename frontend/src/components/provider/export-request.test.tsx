import { fireEvent, render, screen } from "@testing-library/react";
import type { Parameters } from "fhir/r4";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FhirError } from "@/hooks/use-fhir-api";
import { emptyExportBody } from "@/lib/data-export";
import { ExportRequest } from "./export-request";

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

const DELTA = "hl7.fhir.us.davinci-pdex#provider-delta";
const URL = "http://localhost/fhir/Group/g1/$davinci-data-export";

function shownBody(): Parameters {
  return JSON.parse(
    screen.getByLabelText("Request body").textContent ?? "",
  ) as Parameters;
}

function parameters(name: string) {
  return shownBody().parameter?.filter((p) => p.name === name);
}

function Harness({
  start = emptyExportBody(),
  members = ["Patient/a", "Patient/b"],
  sending = false,
  error = null,
  onSend = vi.fn(),
}: {
  start?: Parameters;
  members?: string[];
  sending?: boolean;
  error?: FhirError | null;
  onSend?: () => void;
}) {
  const [body, setBody] = useState(start);
  return (
    <ExportRequest
      url={URL}
      body={body}
      members={members}
      onChange={setBody}
      sending={sending}
      error={error}
      onSend={onSend}
    />
  );
}

function editJson(json: unknown) {
  editedJson = json;
  fireEvent.click(screen.getByRole("button", { name: "Edit JSON" }));
  fireEvent.click(screen.getByRole("button", { name: "save edit" }));
}

describe("ExportRequest", () => {
  beforeEach(() => {
    editedJson = {};
  });

  it("shows the request URL and starts with provider-snapshot", () => {
    render(<Harness />);
    expect(screen.getByText(`POST ${URL}`)).toBeVisible();
    expect(
      screen.getByRole("radio", { name: "provider-snapshot" }),
    ).toBeChecked();
    expect(screen.getByText("None selected: all members")).toBeVisible();
    expect(screen.getByText("None selected: all types")).toBeVisible();
    expect(screen.getByText("provider-delta needs _since")).toBeVisible();
    expect(screen.getByText("to download data for viewing")).toBeVisible();
    expect(
      screen.getByText(
        "data that will be stored as part of the patient record",
      ),
    ).toBeVisible();
    expect(screen.getByText("new or updated data, needs _since")).toBeVisible();
    expect(screen.getByRole("group", { name: "_type" })).toBeVisible();
    expect(screen.getByRole("group", { name: "patient" })).toBeVisible();
    expect(screen.getByRole("group", { name: "exportType" })).toBeVisible();
  });

  it("writes each field into the body", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("radio", { name: "provider-delta" }));
    fireEvent.change(screen.getByLabelText("_since"), {
      target: { value: "2026-12-01T00:00:00Z" },
    });
    fireEvent.change(screen.getByLabelText("_until"), {
      target: { value: "2026-12-02T00:00:00Z" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Condition" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Patient" }));
    fireEvent.change(screen.getByLabelText("_typeFilter"), {
      target: { value: "Condition?clinical-status=active" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Patient/b" }));

    expect(shownBody().parameter).toEqual([
      { name: "exportType", valueCanonical: DELTA },
      { name: "_since", valueInstant: "2026-12-01T00:00:00Z" },
      { name: "_until", valueInstant: "2026-12-02T00:00:00Z" },
      { name: "_type", valueString: "Condition,Patient" },
      { name: "_typeFilter", valueString: "Condition?clinical-status=active" },
      { name: "patient", valueReference: { reference: "Patient/b" } },
    ]);
    expect(screen.queryByText("None selected: all members")).toBeNull();
    expect(screen.queryByText("None selected: all types")).toBeNull();
  });

  it("takes a parameter out of the body when its field is emptied", () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("_since"), {
      target: { value: "2026-12-01T00:00:00Z" },
    });
    fireEvent.change(screen.getByLabelText("_since"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Condition" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Condition" }));
    expect(parameters("_since")).toEqual([]);
    expect(parameters("_type")).toEqual([]);
  });

  it("sets midnight UTC from the date pickers", () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("_since date"), {
      target: { value: "2026-12-01" },
    });
    fireEvent.change(screen.getByLabelText("_until date"), {
      target: { value: "2026-12-02" },
    });
    expect(screen.getByLabelText("_since")).toHaveValue("2026-12-01T00:00:00Z");
    expect(screen.getByLabelText("_until")).toHaveValue("2026-12-02T00:00:00Z");
    expect(parameters("_since")).toEqual([
      { name: "_since", valueInstant: "2026-12-01T00:00:00Z" },
    ]);
  });

  it("shows no date for an instant with a time, and a pick of its date sets midnight", () => {
    render(<Harness />);
    editJson({
      resourceType: "Parameters",
      parameter: [{ name: "_since", valueInstant: "2026-12-01T10:30:00Z" }],
    });
    expect(screen.getByLabelText("_since")).toHaveValue("2026-12-01T10:30:00Z");
    expect(screen.getByLabelText("_since date")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("_since date"), {
      target: { value: "2026-12-01" },
    });
    expect(screen.getByLabelText("_since")).toHaveValue("2026-12-01T00:00:00Z");
  });

  it("takes the parameter out of the body when the picker is cleared", () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("_since date"), {
      target: { value: "2026-12-01" },
    });
    fireEvent.change(screen.getByLabelText("_since date"), {
      target: { value: "" },
    });
    expect(parameters("_since")).toEqual([]);
  });

  it("opens the date picker from the calendar button", () => {
    const showPicker = vi.fn();
    Object.defineProperty(HTMLInputElement.prototype, "showPicker", {
      configurable: true,
      value: showPicker,
    });
    try {
      render(<Harness />);
      fireEvent.click(screen.getByRole("button", { name: "Pick _since date" }));
      expect(showPicker).toHaveBeenCalledOnce();
      expect(showPicker.mock.contexts[0]).toBe(
        screen.getByLabelText("_since date"),
      );
    } finally {
      Reflect.deleteProperty(HTMLInputElement.prototype, "showPicker");
    }
  });

  it("does nothing when the browser has no showPicker", () => {
    render(<Harness />);
    expect(() =>
      fireEvent.click(screen.getByRole("button", { name: "Pick _until date" })),
    ).not.toThrow();
  });

  it("keeps the date input out of the tab order and the accessibility tree", () => {
    render(<Harness />);
    const picker = screen.getByLabelText("_since date");
    expect(picker).toHaveAttribute("aria-hidden", "true");
    expect(picker).toHaveAttribute("tabindex", "-1");
  });

  it("follows the text field in the picker", () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("_since"), {
      target: { value: "2026-12-03T05:00:00Z" },
    });
    expect(screen.getByLabelText("_since date")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("_since"), {
      target: { value: "2026-12-03T00:00:00Z" },
    });
    expect(screen.getByLabelText("_since date")).toHaveValue("2026-12-03");
    fireEvent.change(screen.getByLabelText("_since"), {
      target: { value: "2026-12" },
    });
    expect(screen.getByLabelText("_since date")).toHaveValue("");
  });

  it.each([
    [{ name: "_since", valueDateTime: "2026-12-01" }, true],
    [{ name: "_since", valueInstant: "not an instant" }, false],
    [{ name: "_since", valueInstant: "2026-12-01T10:30:00Z" }, false],
  ])("the cannot-show rule for %j shows: %s", (parameter, shown) => {
    render(<Harness />);
    editJson({ resourceType: "Parameters", parameter: [parameter] });
    const rule = "The body has a _since parameter that this field cannot show";
    if (shown) expect(screen.getByText(rule)).toBeVisible();
    else expect(screen.queryByText(rule)).toBeNull();
  });

  it("reads the fields from a body that Edit JSON gives", () => {
    render(<Harness />);
    editJson({
      resourceType: "Parameters",
      parameter: [
        { name: "exportType", valueCanonical: DELTA },
        { name: "_since", valueInstant: "not an instant" },
        { name: "_type", valueString: "Patient,Condition" },
        { name: "patient", valueReference: { reference: "Patient/a" } },
      ],
    });
    expect(screen.getByRole("radio", { name: "provider-delta" })).toBeChecked();
    expect(screen.getByLabelText("_since")).toHaveValue("not an instant");
    expect(screen.getByRole("checkbox", { name: "Patient" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Condition" })).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Select Patient/a" }),
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Select Patient/b" }),
    ).not.toBeChecked();
  });

  it("accepts a body that is not a valid request and keeps the values that no field shows", () => {
    render(<Harness />);
    editJson({
      parameter: [
        { name: "exportType", valueCanonical: "x#unknown" },
        { name: "patient", valueReference: { display: "no reference" } },
        { name: "_type", valueString: "Patient,Foo" },
        { name: "other", valueString: "kept" },
      ],
    });
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).not.toBeChecked();
    }
    fireEvent.click(screen.getByRole("checkbox", { name: "Condition" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Patient/a" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Patient/a" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Patient" }));

    expect(shownBody()).toEqual({
      parameter: [
        { name: "exportType", valueCanonical: "x#unknown" },
        { name: "patient", valueReference: { display: "no reference" } },
        { name: "_type", valueString: "Foo,Condition" },
        { name: "other", valueString: "kept" },
      ],
    });
  });

  it("does not say none selected while the body has a parameter that the field cannot show", () => {
    render(<Harness />);
    editJson({
      resourceType: "Parameters",
      parameter: [
        { name: "patient", valueReference: { identifier: { value: "1" } } },
        { name: "_type", valueCode: "Patient" },
      ],
    });
    expect(screen.queryByText("None selected: all members")).toBeNull();
    expect(screen.queryByText("None selected: all types")).toBeNull();
    expect(
      screen.getByText(
        "The body has a patient parameter that this table cannot show",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "The body has a _type parameter that these check boxes cannot show",
      ),
    ).toBeVisible();
  });

  it("says so when the body has a patient reference or a type that no row or check box shows", () => {
    render(<Harness />);
    const cannotShowPatient =
      "The body has a patient parameter that this table cannot show";
    const cannotShowType =
      "The body has a _type parameter that these check boxes cannot show";
    const url = {
      name: "patient",
      valueReference: { reference: "http://x/fhir/Patient/a", display: "A" },
    };
    editJson({
      resourceType: "Parameters",
      parameter: [url, { name: "_type", valueString: "Patient,Foo" }],
    });
    expect(screen.getByText(cannotShowPatient)).toBeVisible();
    expect(screen.getByText(cannotShowType)).toBeVisible();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Patient/a" }));
    expect(parameters("patient")).toEqual([
      url,
      { name: "patient", valueReference: { reference: "Patient/a" } },
    ]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Patient/a" }));
    expect(parameters("patient")).toEqual([url]);
    expect(screen.getByText(cannotShowPatient)).toBeVisible();
  });

  it("shows no cannot-show text when every reference and type has a row or a check box", () => {
    render(<Harness />);
    editJson({
      resourceType: "Parameters",
      parameter: [
        { name: "patient", valueReference: { reference: "Patient/a" } },
        { name: "_type", valueString: "Patient" },
      ],
    });
    expect(screen.queryByText(/cannot show/)).toBeNull();
  });

  it("locks the fields when parameter is not an array", () => {
    render(<Harness />);
    const odd = { resourceType: "Parameters", parameter: { name: "x" } };
    editJson(odd);
    expect(
      screen.getByText(
        "The fields cannot change this body: parameter is not an array. Use Edit JSON.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("_since")).toBeDisabled();
    expect(screen.getByLabelText("_since date")).toBeDisabled();
    expect(screen.getByLabelText("_until")).toBeDisabled();
    expect(screen.getByLabelText("_until date")).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Pick _since date" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Pick _until date" }),
    ).toBeDisabled();
    expect(screen.getByLabelText("_typeFilter")).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Condition" })).toBeDisabled();
    expect(
      screen.getByRole("checkbox", { name: "Select Patient/a" }),
    ).toBeDisabled();
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).toBeDisabled();
    }
    expect(shownBody()).toEqual(odd);
    expect(screen.getByRole("button", { name: "Edit JSON" })).toBeEnabled();
  });

  it("shows no lock text for a body that the fields can change", () => {
    render(<Harness />);
    expect(screen.queryByText(/cannot change this body/)).toBeNull();
  });

  it("does not take a JSON value that is not an object", () => {
    render(<Harness />);
    editJson([1]);
    expect(saveAnswer).toBe(false);
    expect(
      screen.getByRole("radio", { name: "provider-snapshot" }),
    ).toBeChecked();
  });

  it("lists the Patient members of the Group in a table", () => {
    render(<Harness members={[]} />);
    expect(screen.getByText("No Patient member in this Group.")).toBeVisible();
  });

  it("sends with Send, and disables Send only while a request is on its way", () => {
    const onSend = vi.fn();
    const { rerender } = render(<Harness onSend={onSend} />);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenCalledTimes(1);
    rerender(<Harness onSend={onSend} sending />);
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("shows a kick-off error with its answer", () => {
    const error = Object.assign(new Error("Kick-off answer is 400, not 202"), {
      status: 400,
      body: "<html>Bad Request</html>",
    });
    render(<Harness error={error} />);
    expect(screen.getByText("Kick-off answer: 400")).toBeVisible();
  });
});
