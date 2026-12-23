import { useQueryClient } from "@tanstack/react-query";
import { Server } from "lucide-react";
import { useRef, useState } from "react";
import {
  HeaderEditor,
  headerEditorError,
  validCustomHeaders,
} from "@/components/header-editor";
import { QueryError } from "@/components/query-error";
import { ConnectionState } from "@/components/server-status";
import { SignInSection, Value } from "@/components/sign-in-section";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { useServerStatus } from "@/hooks/use-fhir-api";
import { useFhirServer, useServerSelection } from "@/hooks/use-fhir-server";
import {
  type CustomHeader,
  getStoredServerHeaders,
  setStoredServerHeaders,
} from "@/lib/fhir-config";

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface ServerHeadersProps {
  serverUrl: string;
  onSaved: () => void;
}

/** Edits the active server's headers, every valid change is saved at once. */
function ServerHeaders({ serverUrl, onSaved }: ServerHeadersProps) {
  const [headers, setHeaders] = useState<CustomHeader[]>(() =>
    getStoredServerHeaders(serverUrl),
  );
  const handleChange = (next: CustomHeader[]) => {
    setHeaders(next);
    if (
      !headerEditorError(next) &&
      setStoredServerHeaders(serverUrl, validCustomHeaders(next))
    ) {
      onSaved();
    }
  };
  return <HeaderEditor headers={headers} onChange={handleChange} />;
}

export function SettingsDialog({ open, onOpenChange }: SettingsDialogProps) {
  const {
    serverUrl,
    presetServers,
    setServerUrl,
    isCustomServer,
    customServerAllowed,
  } = useFhirServer();
  const queryClient = useQueryClient();
  // Open queries refetch with the new headers once, when the dialog closes
  const headersChanged = useRef(false);
  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && headersChanged.current) {
      headersChanged.current = false;
      queryClient.invalidateQueries({ queryKey: ["fhir"] });
    }
    onOpenChange(nextOpen);
  };
  const { isConnected, isLoading, latency, error, refetch } =
    useServerStatus(serverUrl);
  const {
    customUrl,
    setCustomUrl,
    showCustomInput,
    isEditing,
    handleServerChange,
    handleCustomUrlSubmit,
  } = useServerSelection(setServerUrl, isCustomServer, serverUrl);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Server className="h-5 w-5" />
            Settings
          </DialogTitle>
          <DialogDescription>
            Configure your FHIR server connection
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="server-select">FHIR Server</Label>
            <Select
              value={isCustomServer ? "custom" : serverUrl}
              onValueChange={handleServerChange}
            >
              <SelectTrigger id="server-select">
                <SelectValue placeholder="Select a server" />
              </SelectTrigger>
              <SelectContent>
                {presetServers.map((s) => (
                  <SelectItem key={s.url} value={s.url}>
                    {s.name}
                  </SelectItem>
                ))}
                {customServerAllowed && (
                  <SelectItem value="custom">Custom URL...</SelectItem>
                )}
              </SelectContent>
            </Select>
          </div>

          {showCustomInput && (
            <div className="space-y-2">
              <Label htmlFor="custom-url">Custom Server URL</Label>
              <div className="flex gap-2">
                <Input
                  id="custom-url"
                  placeholder="https://your-fhir-server.com/fhir"
                  value={customUrl}
                  onChange={(e) => setCustomUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      handleCustomUrlSubmit();
                    }
                  }}
                  className="flex-1"
                />
                {isEditing && (
                  <Button onClick={handleCustomUrlSubmit} size="sm">
                    Connect
                  </Button>
                )}
              </div>
            </div>
          )}

          <ServerHeaders
            key={serverUrl}
            serverUrl={serverUrl}
            onSaved={() => {
              headersChanged.current = true;
            }}
          />

          <SignInSection key={`sign-in ${serverUrl}`} serverUrl={serverUrl} />

          <Separator />

          <div className="space-y-2">
            <Label>Connection Status</Label>
            <div className="flex items-center justify-between p-3 rounded-md border bg-muted/50">
              <div className="flex items-center gap-2 text-sm">
                <ConnectionState
                  isLoading={isLoading}
                  isConnected={isConnected}
                  latency={latency}
                />
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => refetch()}
                disabled={isLoading}
              >
                Test
              </Button>
            </div>

            {!isConnected && !isLoading && (
              <QueryError
                error={error}
                fallback="Failed to connect to FHIR server"
                className="text-xs"
              />
            )}

            <Value label="URL" value={serverUrl} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
