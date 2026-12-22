import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { hasStoredScenarios, useOpenScenario } from "./use-open-scenario";

const STORAGE_KEY = "fhir-open-scenario";
const otherServer = "https://other.example.org/fhir";
const choice = { scenario: "patient", memberId: "pa-1" } as const;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("useOpenScenario", () => {
  it("reads the choice that it set", () => {
    const { result } = renderHook(() => useOpenScenario());
    expect(result.current.openScenario).toBeUndefined();

    act(() => result.current.setOpenScenario(choice));

    expect(result.current.openScenario).toEqual(choice);
  });

  it("reads undefined for another server URL", () => {
    const { result } = renderHook(() => useOpenScenario());
    act(() => result.current.setOpenScenario(choice));

    localStorage.setItem("fhir-server-url", otherServer);
    const other = renderHook(() => useOpenScenario());

    expect(other.result.current.openScenario).toBeUndefined();
  });

  it("removes the choice", () => {
    const { result } = renderHook(() => useOpenScenario());
    act(() => result.current.setOpenScenario(choice));

    act(() => result.current.setOpenScenario(undefined));

    expect(result.current.openScenario).toBeUndefined();
    expect(sessionStorage.getItem(STORAGE_KEY)).toBe("{}");
  });

  it.each(["not json", "null", "[]"])(
    "reads undefined for the stored text %s",
    (raw) => {
      sessionStorage.setItem(STORAGE_KEY, raw);
      const { result } = renderHook(() => useOpenScenario());

      expect(result.current.openScenario).toBeUndefined();
    },
  );

  it("reads undefined for an entry with no member", () => {
    const { result } = renderHook(() => useOpenScenario());
    act(() => result.current.setOpenScenario(choice));
    const [serverUrl] = Object.keys(
      JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}"),
    );
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ [serverUrl]: { scenario: "patient" } }),
    );

    const fresh = renderHook(() => useOpenScenario());

    expect(fresh.result.current.openScenario).toBeUndefined();
  });

  it("reads the provider form that it set", () => {
    const { result } = renderHook(() => useOpenScenario());

    act(() => result.current.setOpenScenario({ scenario: "provider" }));

    expect(result.current.openScenario).toEqual({ scenario: "provider" });
  });

  it("reads the payer form that it set", () => {
    const { result } = renderHook(() => useOpenScenario());

    act(() => result.current.setOpenScenario({ scenario: "payer" }));

    expect(result.current.openScenario).toEqual({ scenario: "payer" });
  });

  it("reads undefined for an entry of an unknown form", () => {
    const { result } = renderHook(() => useOpenScenario());
    act(() => result.current.setOpenScenario(choice));
    const [serverUrl] = Object.keys(
      JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}"),
    );
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ [serverUrl]: { scenario: "other" } }),
    );

    const fresh = renderHook(() => useOpenScenario());

    expect(fresh.result.current.openScenario).toBeUndefined();
  });

  it("reports no stored scenarios with no key", () => {
    expect(hasStoredScenarios()).toBe(false);
  });

  it("reports stored scenarios for an empty set", () => {
    sessionStorage.setItem(STORAGE_KEY, "{}");

    expect(hasStoredScenarios()).toBe(true);
  });

  it("reports stored scenarios for an entry", () => {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ [otherServer]: { scenario: "provider" } }),
    );

    expect(hasStoredScenarios()).toBe(true);
  });

  it("gives one change to two mounted hooks", () => {
    const first = renderHook(() => useOpenScenario());
    const second = renderHook(() => useOpenScenario());

    act(() => first.result.current.setOpenScenario(choice));

    expect(second.result.current.openScenario).toEqual(choice);
  });
});
