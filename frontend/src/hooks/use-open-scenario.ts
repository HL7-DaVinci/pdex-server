import { useCallback, useSyncExternalStore } from "react";
import type { B2bScenario } from "@/lib/sign-in";
import { useFhirServer } from "./use-fhir-server";

/** The scenario that the tester chose on a target that needs no sign-in. */
export type OpenScenario =
  | { scenario: "patient"; memberId: string }
  | { scenario: B2bScenario };

const STORAGE_KEY = "fhir-open-scenario";

// The browser can refuse access to its storage. The store is then empty.
const openScenarioStore = {
  listeners: new Set<() => void>(),

  getSnapshot(): string | null {
    try {
      return sessionStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  },

  getServerSnapshot(): string | null {
    return null;
  },

  subscribe(listener: () => void): () => void {
    openScenarioStore.listeners.add(listener);
    return () => openScenarioStore.listeners.delete(listener);
  },

  emit(): void {
    for (const listener of openScenarioStore.listeners) {
      listener();
    }
  },

  set(serverUrl: string, value: OpenScenario | undefined): void {
    const all = parseScenarios(openScenarioStore.getSnapshot());
    if (value) {
      all[serverUrl] = value;
    } else {
      delete all[serverUrl];
    }
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(all));
    } catch {
      return;
    }
    openScenarioStore.emit();
  },
};

function parseScenarios(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function isOpenScenario(value: unknown): value is OpenScenario {
  const entry = value as { scenario?: unknown; memberId?: unknown } | null;
  return entry?.scenario === "patient"
    ? typeof entry.memberId === "string"
    : entry?.scenario === "provider" || entry?.scenario === "payer";
}

/** True when this tab has stored scenarios, also an empty set. Blocked storage counts as true. */
export function hasStoredScenarios(): boolean {
  try {
    return sessionStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return true;
  }
}

/** The open scenario of the selected server URL, one entry for each URL. */
export function useOpenScenario(): {
  openScenario: OpenScenario | undefined;
  setOpenScenario: (value: OpenScenario | undefined) => void;
} {
  const { serverUrl } = useFhirServer();
  const raw = useSyncExternalStore(
    openScenarioStore.subscribe,
    openScenarioStore.getSnapshot,
    openScenarioStore.getServerSnapshot,
  );
  const entry = parseScenarios(raw)[serverUrl];

  const setOpenScenario = useCallback(
    (value: OpenScenario | undefined) =>
      openScenarioStore.set(serverUrl, value),
    [serverUrl],
  );

  return {
    openScenario: isOpenScenario(entry) ? entry : undefined,
    setOpenScenario,
  };
}
