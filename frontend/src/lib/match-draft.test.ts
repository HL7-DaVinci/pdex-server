import { beforeEach, describe, expect, it } from "vitest";
import { clearDraft, loadDraft, saveDraft } from "./match-draft";
import { buildMemberBlock } from "./provider-match";

const block = buildMemberBlock({
  family: "Marquez",
  given: "Elena",
  birthDate: "",
  gender: "",
  providerPatientId: "",
  memberId: "",
  payor: {},
  practitionerNpi: "",
  organizationNpi: "",
  attestedOn: "",
});

describe("match draft", () => {
  beforeEach(() => sessionStorage.clear());

  it("returns the saved blocks of one server only", () => {
    saveDraft("https://a/fhir", "", [block]);
    expect(loadDraft("https://a/fhir", "")).toEqual([block]);
    expect(loadDraft("https://b/fhir", "")).toBeUndefined();
  });

  it.each([
    ["corrupt JSON", "{not json"],
    ["a non-array", JSON.stringify({ "https://a/fhir": { patient: {} } })],
    ["an empty array", JSON.stringify({ "https://a/fhir": [] })],
    [
      "an element of the wrong shape",
      JSON.stringify({ "https://a/fhir": [block, { patient: {} }] }),
    ],
  ])("reads %s as no draft", (_name, stored) => {
    sessionStorage.setItem("provider-match-draft", stored);
    expect(loadDraft("https://a/fhir", "")).toBeUndefined();
  });

  it("clears the draft of one server only", () => {
    saveDraft("https://a/fhir", "", [block]);
    saveDraft("https://b/fhir", "", [block]);
    clearDraft("https://a/fhir");
    expect(loadDraft("https://a/fhir", "")).toBeUndefined();
    expect(loadDraft("https://b/fhir", "")).toEqual([block]);
  });

  it("loads a draft only for the requester it was made for", () => {
    saveDraft("https://a/fhir", "org-a", [block]);
    expect(loadDraft("https://a/fhir", "org-b")).toBeUndefined();
    expect(loadDraft("https://a/fhir", "")).toBeUndefined();
    expect(loadDraft("https://a/fhir", "org-a")).toEqual([block]);
  });

  it("loads a draft of the old form only for a session with no object", () => {
    sessionStorage.setItem(
      "provider-match-draft",
      JSON.stringify({ "https://a/fhir": [block] }),
    );
    expect(loadDraft("https://a/fhir", "org-a")).toBeUndefined();
    expect(loadDraft("https://a/fhir", "")).toEqual([block]);
  });
});
