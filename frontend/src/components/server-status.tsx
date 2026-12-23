import { Loader2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useCapabilityStatement, useServerStatus } from "@/hooks/use-fhir-api";
import { useFhirServer } from "@/hooks/use-fhir-server";
import { cn } from "@/lib/utils";

/** The parent gives the layout. */
export function ConnectionState({
  isLoading,
  isConnected,
  latency,
}: {
  isLoading: boolean;
  isConnected: boolean;
  latency?: number;
}) {
  return (
    <>
      {isLoading ? (
        <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
      ) : (
        <span
          className={cn(
            "size-2 shrink-0 rounded-full",
            isConnected ? "bg-success" : "bg-destructive-text",
          )}
        />
      )}
      <span
        className={cn(
          "text-muted-foreground",
          isConnected && "text-foreground",
        )}
      >
        {isLoading
          ? "Connecting..."
          : isConnected
            ? "Connected"
            : "Disconnected"}
      </span>
      {isConnected && latency && (
        <span className="text-xs text-muted-foreground">{latency}ms</span>
      )}
    </>
  );
}

export function ServerStatus() {
  const { serverUrl } = useFhirServer();
  const { isConnected, isLoading, latency, error } = useServerStatus(serverUrl);
  const { data: capability } = useCapabilityStatement(serverUrl);

  // Track previous connection state to show toast notifications
  const wasConnected = useRef(false);

  useEffect(() => {
    // Don't show toasts while loading
    if (isLoading) return;

    // Connection state changed
    if (!isConnected && wasConnected.current) {
      toast.error("Disconnected from FHIR server", {
        description: error instanceof Error ? error.message : "Connection lost",
      });
    }

    wasConnected.current = isConnected;
  }, [isConnected, isLoading, error]);

  const getTooltipContent = () => {
    if (isLoading) return "Connecting to FHIR server...";
    if (isConnected) {
      return `Connected to FHIR server${latency ? ` (${latency}ms)` : ""}`;
    }
    return error instanceof Error
      ? `Connection failed: ${error.message}`
      : "Failed to connect to FHIR server";
  };

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="flex items-center gap-2 text-sm cursor-default">
          <ConnectionState
            isLoading={isLoading}
            isConnected={isConnected}
            latency={latency}
          />
          {isConnected && capability?.fhirVersion && (
            <Badge variant="outline" className="h-5 text-primary">
              {capability.fhirVersion}
            </Badge>
          )}
        </div>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        <p>{getTooltipContent()}</p>
      </TooltipContent>
    </Tooltip>
  );
}
