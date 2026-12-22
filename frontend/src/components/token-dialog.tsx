import { KeyRound } from "lucide-react";
import { useEffect, useState } from "react";
import { CodeView } from "@/components/code-view";
import { Row } from "@/components/labeled-row";
import { copy } from "@/components/provider/request-review";
import { QueryError } from "@/components/query-error";
import { useSignInStatus } from "@/components/sign-in-section";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useFhirServer } from "@/hooks/use-fhir-server";
import { decodeJwt } from "@/lib/jwt";
import { getToken, type SignInStatus } from "@/lib/sign-in";

const TIME_MEMBERS = ["exp", "iat", "nbf"] as const;

function isoTime(seconds: unknown): string | undefined {
  if (typeof seconds !== "number") {
    return undefined;
  }
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function tokenEndpoint(status: SignInStatus): string | undefined {
  if (status.grant === "client_credentials") {
    return status.udapB2b?.tokenEndpoint;
  }
  return status.client?.method === "udap"
    ? status.udap?.tokenEndpoint
    : status.tokenEndpoint;
}

function Rows({ rows }: { rows: [string, string | undefined][] }) {
  return (
    <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
      {rows.map(
        ([label, value]) =>
          value && (
            <Row key={label} label={label} compact>
              <code className="break-all text-xs">{value}</code>
            </Row>
          ),
      )}
    </div>
  );
}

/**
 * Holds the token in its own state, so that it is gone when the dialog
 * closes. Radix does not keep the content of a closed dialog.
 */
function TokenContent({
  server,
  serverUrl,
  status,
}: {
  server: string;
  serverUrl: string;
  status: SignInStatus | undefined;
}) {
  const [token, setToken] = useState<string>();
  const [error, setError] = useState<Error>();

  useEffect(() => {
    let current = true;
    getToken(server).then(
      (value) => current && setToken(value),
      (reason: unknown) =>
        current &&
        setError(reason instanceof Error ? reason : new Error(String(reason))),
    );
    return () => {
      current = false;
    };
  }, [server]);

  if (error) {
    return <QueryError error={error} fallback="Failed to read the token" />;
  }
  if (token === undefined) {
    return <p className="text-xs text-muted-foreground">Loading...</p>;
  }
  const jwt = decodeJwt(token);
  const times = TIME_MEMBERS.map((name): [string, string | undefined] => [
    name,
    isoTime(jwt?.payload[name]),
  ]);
  return (
    <div className="min-w-0 space-y-4">
      <div className="space-y-2">
        <section aria-label="Access token">
          <pre className="max-h-40 overflow-auto rounded-md border p-2 font-mono text-xs break-all whitespace-pre-wrap">
            {token}
          </pre>
        </section>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void copy(token, "Token")}
          >
            Copy token
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void copy(
                `Authorization: Bearer ${token}`,
                "Authorization header",
              )
            }
          >
            Copy Authorization header
          </Button>
        </div>
      </div>
      <Rows
        rows={[
          ["FHIR server", serverUrl],
          ["grant", status?.grant],
          ["scope", status?.scope],
          ["expires at", status?.expiresAt],
          ["token endpoint", status && tokenEndpoint(status)],
        ]}
      />
      {jwt ? (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Decoded in this page. The signature is not checked.
          </p>
          <h4 className="text-xs font-semibold">Header</h4>
          <CodeView
            value={JSON.stringify(jwt.header, null, 2)}
            language="json"
            label="Token header"
          />
          <h4 className="text-xs font-semibold">Payload</h4>
          <Rows rows={times} />
          <CodeView
            value={JSON.stringify(jwt.payload, null, 2)}
            language="json"
            label="Token payload"
          />
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">The token is not a JWT.</p>
      )}
    </div>
  );
}

/** A button that opens the access token of the session. The token is read when the dialog opens. */
export function TokenDialog({ server }: { server: string }) {
  const { serverUrl } = useFhirServer();
  const {
    query: { data: status },
  } = useSignInStatus(serverUrl);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          aria-label="View token"
          title="View token"
        >
          <KeyRound aria-hidden />
          <span className="hidden xl:inline">View token</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-x-hidden overflow-y-auto [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>Access token</DialogTitle>
          <DialogDescription>
            The token that the app server holds for this session.
          </DialogDescription>
        </DialogHeader>
        <TokenContent server={server} serverUrl={serverUrl} status={status} />
      </DialogContent>
    </Dialog>
  );
}
