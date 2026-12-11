import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Pin,
  PinOff,
  Trash2,
  X,
} from "lucide-react";
import {
  memo,
  type ReactNode,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";
import {
  JsonViewerDialog,
  useJsonViewer,
} from "@/components/json-viewer-dialog";
import { useSignInStatus } from "@/components/sign-in-section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useFhirServer } from "@/hooks/use-fhir-server";
import {
  decodeUrl,
  displayUrl,
  formatLogTime,
  type RequestLogEntry,
  requestLog,
  summarizeBody,
  toCurl,
} from "@/lib/request-log";
import { cn } from "@/lib/utils";

export const DRAWER_WIDTH = "33vw";
const PIN_STORAGE_KEY = "request-log-pinned";

function getStoredPinState(): boolean {
  try {
    return localStorage.getItem(PIN_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

interface RequestLogDrawerProps {
  open: boolean;
  onClose: () => void;
  onPinnedChange: (pinned: boolean) => void;
}

export function RequestLogDrawer({
  open,
  onClose,
  onPinnedChange,
}: RequestLogDrawerProps) {
  const entries = useSyncExternalStore(
    requestLog.subscribe,
    requestLog.getSnapshot,
  );
  const { serverUrl } = useFhirServer();
  const [pinned, setPinned] = useState(getStoredPinState);
  const [urlFilter, setUrlFilter] = useState("");
  const { viewerData, openViewer, closeViewer } = useJsonViewer();

  useEffect(() => {
    onPinnedChange(pinned);
  }, [pinned, onPinnedChange]);

  const togglePin = () => {
    localStorage.setItem(PIN_STORAGE_KEY, String(!pinned));
    setPinned(!pinned);
  };

  const query = urlFilter.trim().toLowerCase();
  const shown = entries.filter((entry) =>
    decodeUrl(entry.url).toLowerCase().includes(query),
  );

  return (
    <>
      <aside
        aria-label="FHIR requests"
        inert={!open}
        className={cn(
          "fixed top-0 right-0 bottom-0 z-40 flex min-w-96 flex-col border-l bg-background transition-transform duration-300",
          open ? "translate-x-0" : "translate-x-full",
          // Not pinned, the drawer covers page content, so it gets a raised look
          open &&
            !pinned &&
            "border-l-2 bg-popover shadow-[-16px_0_40px_-8px_rgb(0_0_0/0.3)] dark:shadow-[-24px_0_48px_0_rgb(0_0_0/0.6)]",
        )}
        style={{ width: DRAWER_WIDTH }}
      >
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-4">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">FHIR requests</h2>
            <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
              {shown.length === entries.length
                ? entries.length
                : `${shown.length} / ${entries.length}`}
            </Badge>
          </div>
          <div className="flex items-center gap-1">
            <IconButton
              label={pinned ? "Unpin drawer" : "Pin drawer"}
              tooltip={pinned ? "Unpin" : "Pin"}
              onClick={togglePin}
            >
              {pinned ? (
                <PinOff className="h-3.5 w-3.5" />
              ) : (
                <Pin className="h-3.5 w-3.5" />
              )}
            </IconButton>
            <IconButton
              label="Clear log"
              tooltip="Clear"
              onClick={requestLog.clear}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </IconButton>
            <IconButton label="Close drawer" tooltip="Close" onClick={onClose}>
              <X className="h-3.5 w-3.5" />
            </IconButton>
          </div>
        </div>

        <SignInLine serverUrl={serverUrl} />

        <div className="border-b px-3 py-2">
          <Input
            value={urlFilter}
            onChange={(e) => setUrlFilter(e.target.value)}
            placeholder="Filter by URL"
            aria-label="Filter by URL"
            className="h-8 text-xs"
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {shown.length === 0 ? (
            <p className="py-12 text-center text-xs text-muted-foreground">
              {entries.length === 0
                ? "No requests logged"
                : "No requests match the filter"}
            </p>
          ) : (
            <div className="divide-y">
              {shown.map((entry) => (
                <RequestRow
                  key={entry.id}
                  entry={entry}
                  serverUrl={serverUrl}
                  onViewJson={openViewer}
                />
              ))}
            </div>
          )}
        </div>
      </aside>

      {viewerData && (
        <JsonViewerDialog
          data={viewerData.data}
          title={viewerData.title}
          description={viewerData.description}
          onClose={closeViewer}
        />
      )}
    </>
  );
}

function IconButton({
  label,
  tooltip,
  onClick,
  children,
}: {
  label: string;
  tooltip: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          onClick={onClick}
          aria-label={label}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{tooltip}</TooltipContent>
    </Tooltip>
  );
}

function SignInLine({ serverUrl }: { serverUrl: string }) {
  const {
    server,
    query: { data: status },
  } = useSignInStatus(serverUrl);
  if (server === undefined || !status?.signedIn) {
    return null;
  }
  return (
    <div className="space-y-1 border-b px-3 py-1.5 text-[11px] text-muted-foreground">
      {status.fhirUser && (
        <p>
          fhirUser <code className="break-all">{status.fhirUser}</code>
        </p>
      )}
      {status.scope && (
        <p>
          scope <code className="break-all">{status.scope}</code>
        </p>
      )}
      <p>The app server adds the Authorization header.</p>
    </div>
  );
}

const RequestRow = memo(function RequestRow({
  entry,
  serverUrl,
  onViewJson,
}: {
  entry: RequestLogEntry;
  serverUrl: string;
  onViewJson: (data: unknown, title: string, description?: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const shownUrl = displayUrl(entry.url, serverUrl);
  const status = entry.status ?? "ERR";
  const success =
    entry.status !== null && entry.status >= 200 && entry.status < 300;
  const Chevron = expanded ? ChevronDown : ChevronRight;

  return (
    <div className="text-xs">
      <button
        type="button"
        aria-expanded={expanded}
        className="flex w-full items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-accent/50"
        onClick={() => setExpanded(!expanded)}
      >
        <Chevron className="mt-1 h-3 w-3 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-start gap-1.5">
            <Badge
              variant={success ? "outline" : "destructive"}
              className={cn(
                "px-1.5 py-0 font-mono text-[10px]",
                success &&
                  "border-transparent bg-green-600/15 text-green-700 dark:text-green-400",
              )}
            >
              {status}
            </Badge>
            <span className="shrink-0 font-medium text-muted-foreground">
              {entry.method}
            </span>
            <span className="min-w-0 flex-1 break-all font-mono">
              {shownUrl}
            </span>
            {entry.viaProxy && (
              <Badge variant="outline" className="px-1 py-0 text-[9px]">
                via proxy
              </Badge>
            )}
          </div>
          <div className="flex items-start gap-2 text-muted-foreground">
            <span className="min-w-0 flex-1 break-words">
              {summarizeBody(entry.responseBody)}
            </span>
            <span className="shrink-0 tabular-nums">{entry.duration} ms</span>
            <span className="shrink-0 tabular-nums">
              {formatLogTime(entry.timestamp)}
            </span>
          </div>
        </div>
      </button>

      {expanded && (
        <div className="space-y-2 px-3 pb-3 pl-8">
          <HeaderList title="Request headers" headers={entry.requestHeaders} />
          <HeaderList
            title="Response headers"
            headers={entry.responseHeaders}
          />
          <div className="flex flex-wrap gap-2">
            {entry.requestBody !== null && (
              <Button
                variant="outline"
                size="sm"
                className="h-6 px-2 text-[10px]"
                onClick={() =>
                  onViewJson(
                    entry.requestBody,
                    `Request: ${entry.method} ${shownUrl}`,
                    `${status} ${entry.url}`,
                  )
                }
              >
                Request body
              </Button>
            )}
            {entry.responseBody !== null && (
              <Button
                variant="outline"
                size="sm"
                className="h-6 px-2 text-[10px]"
                onClick={() =>
                  onViewJson(
                    entry.responseBody,
                    `Response: ${entry.method} ${shownUrl}`,
                    `${status} ${entry.url}`,
                  )
                }
              >
                Response body
              </Button>
            )}
            <CopyCurlButton entry={entry} />
          </div>
        </div>
      )}
    </div>
  );
});

function HeaderList({
  title,
  headers,
}: {
  title: string;
  headers: [string, string][];
}) {
  return (
    <div>
      <p className="font-medium text-muted-foreground">{title}</p>
      {headers.length === 0 ? (
        <p className="font-mono text-muted-foreground">none</p>
      ) : (
        <ul className="font-mono">
          {headers.map(([name, value]) => (
            <li key={name} className="break-all">
              {name}: {value}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CopyCurlButton({ entry }: { entry: RequestLogEntry }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(toCurl(entry));
      setCopied(true);
      toast.success("curl command copied to clipboard");
    } catch {
      toast.error("Failed to copy to clipboard");
    }
  };

  return (
    <Button
      variant="outline"
      size="sm"
      className="h-6 px-2 text-[10px]"
      onClick={copy}
    >
      {copied ? (
        <>
          <Check className="h-3 w-3" />
          Copied
        </>
      ) : (
        <>
          <Copy className="h-3 w-3" />
          Copy as curl
        </>
      )}
    </Button>
  );
}
