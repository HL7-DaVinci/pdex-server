import { render } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ServerStatus } from "./server-status";

let status: { isConnected: boolean; isLoading: boolean };

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/hooks/use-fhir-server", () => ({
  useFhirServer: () => ({ serverUrl: "/fhir" }),
}));
vi.mock("@/hooks/use-fhir-api", () => ({
  useServerStatus: () => status,
  useCapabilityStatement: () => ({}),
}));

const loading = { isConnected: false, isLoading: true };
const connected = { isConnected: true, isLoading: false };
const failed = { isConnected: false, isLoading: false };

function show(...states: (typeof status)[]) {
  const tree = () => (
    <TooltipProvider>
      <ServerStatus />
    </TooltipProvider>
  );
  status = loading;
  const view = render(tree());
  for (const next of states) {
    status = next;
    view.rerender(tree());
  }
}

describe("ServerStatus toasts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    [0, "a first load with no connection", [failed]],
    [0, "a connection that loads again", [connected, loading, connected]],
    [1, "a lost connection", [connected, failed]],
  ])("gives %i errors for %s", (count, _name, states) => {
    show(...states);
    expect(toast.error).toHaveBeenCalledTimes(count);
  });
});
