import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { PatientPicker, ScenarioChooser } from "@/components/scenario-chooser";
import {
  INSECURE_PAGE,
  isInsecurePage,
  SignInButton,
  SignOutButton,
  signInStatusKey,
  useReloadAtExpiry,
  useSignInStatus,
  Value,
} from "@/components/sign-in-section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  patientCountKey,
  useRequiresAuthorization,
} from "@/hooks/use-clinical-api";
import { useFhirServer } from "@/hooks/use-fhir-server";
import { useOpenScenario } from "@/hooks/use-open-scenario";
import { getStoredSignInFields, type SignInStatus } from "@/lib/sign-in";

interface SignInGateProps {
  children: ReactNode;
  onOpenSettings: () => void;
}

/**
 * True while the selected server requires a sign-in, and undefined until the
 * deciding answer arrives. For the server of this app, the sign-in status
 * decides and no count request is sent. For each other server, a 401 answer
 * to the Patient count request decides.
 */
export function useSignInRequired(): boolean | undefined {
  const { serverUrl } = useFhirServer();
  const { server, query: statusQuery } = useSignInStatus(serverUrl);
  const ownServer = server === "/fhir";
  const authorization = useRequiresAuthorization(!ownServer);
  if (ownServer ? !statusQuery.isFetched : authorization.isLoading) {
    return undefined;
  }
  return ownServer ? !statusQuery.data?.signedIn : authorization.data === true;
}

/**
 * Shows the sign-in page in place of `children` while the selected server
 * requires a sign-in.
 */
export function SignInGate({ children, onOpenSettings }: SignInGateProps) {
  const { serverUrl } = useFhirServer();
  const queryClient = useQueryClient();
  // Read from the start together with the header, so the page gets the
  // one-time error of the first status request
  const { server, query: statusQuery } = useSignInStatus(serverUrl);
  const ownServer = server === "/fhir";
  const required = useSignInRequired();

  // A 401 on a later FHIR request, for example after the token expired,
  // repeats the decision. On another server, the gate repeats the count
  // request. On the server of this app, the gate reads the sign-in status again
  // only while the status is signed in. A read while signed out removes the
  // one-time error.
  useEffect(() => {
    const key = ownServer
      ? signInStatusKey(server)
      : patientCountKey(serverUrl);
    return queryClient.getQueryCache().subscribe((event) => {
      if (
        event.type === "updated" &&
        event.action.type === "error" &&
        event.action.error?.status === 401 &&
        event.query.queryKey[0] === "fhir" &&
        (ownServer
          ? queryClient.getQueryData<SignInStatus>(key)?.signedIn === true
          : queryClient.getQueryData(key) !== true)
      ) {
        queryClient.invalidateQueries({ queryKey: key });
      }
    });
  }, [ownServer, queryClient, server, serverUrl]);

  // Nothing shows until the first answers arrive, so neither the page nor the
  // content flashes
  if (required === undefined) {
    return null;
  }
  if (!required) {
    // The page does not show, so the one-time error of a failed sign-in shows
    // here
    const error = statusQuery.data?.error;
    return (
      <>
        {error && <p className="px-6 pt-4 text-sm text-destructive">{error}</p>}
        {children}
      </>
    );
  }
  if (server !== undefined && !statusQuery.isFetched) {
    return null;
  }

  const status = statusQuery.data;
  const client = status && offeredClient(status);
  // With no saved values, the one Sign in button saves the UDAP values with
  // this scope first
  const udapScope =
    server !== undefined && !client
      ? getStoredSignInFields(server).scope
      : undefined;
  const signIn =
    server !== undefined && (status?.offered || status?.udap?.offered) ? (
      client?.method === "client" ? (
        <>
          <Value
            label="Authorization endpoint"
            value={status.authorizationEndpoint ?? ""}
          />
          <Value label="Token endpoint" value={status.tokenEndpoint ?? ""} />
          <Value label="Client id" value={client.clientId} />
          <SignInButton server={server} status={status} />
        </>
      ) : status.udap?.offered ? (
        // One branch for the saved UDAP values and for no saved values, so a
        // failed start after the save keeps the button and its reason
        <>
          <Value
            label="Authorization endpoint"
            value={status.udap.authorizationEndpoint ?? ""}
          />
          <Value
            label="Token endpoint"
            value={status.udap.tokenEndpoint ?? ""}
          />
          <Value
            label="Registration endpoint"
            value={status.udap.registrationEndpoint ?? ""}
          />
          {udapScope !== undefined && (
            <Value label="Scopes" value={udapScope} />
          )}
          <SignInButton server={server} status={status} udapScope={udapScope} />
        </>
      ) : isInsecurePage() ? (
        // The settings dialog has no form on this page, so it cannot save
        <p className="text-sm text-destructive">{INSECURE_PAGE}</p>
      ) : (
        <>
          <p className="text-sm">
            Save a client id and scopes for this server in the settings.
          </p>
          <Button variant="outline" size="sm" onClick={onOpenSettings}>
            Open settings
          </Button>
        </>
      )
    ) : (
      <>
        <p className="text-sm">The app found no sign-in for this server.</p>
        {status?.plainHttp && (
          <p className="text-sm text-destructive">{status.reason}</p>
        )}
      </>
    );
  // The patient select is a help of the server of this app only, because only
  // that server gives the list of people. Another server uses its own sign-in.
  const picker =
    server === "/fhir" &&
    status !== undefined &&
    (client !== undefined || status.udap?.offered === true) &&
    window.APP_CONFIG?.login?.people === true &&
    !isInsecurePage();
  return (
    <div className="p-6 space-y-3 max-w-xl">
      <h2 className="text-base font-semibold">Sign in</h2>
      <p className="text-sm text-muted-foreground">
        This FHIR server requires authorization.
      </p>
      <ScenarioChooser>
        {picker ? (
          <PatientPicker server={server} status={status} udapScope={udapScope}>
            {signIn}
          </PatientPicker>
        ) : (
          signIn
        )}
      </ScenarioChooser>
      {status?.udap?.offered === false && (
        <p className="text-sm text-destructive">{status.udap.reason}</p>
      )}
      {status?.error && (
        <p className="text-sm text-destructive">{status.error}</p>
      )}
    </div>
  );
}

// A saved method counts only while the server offers it. Else the page shows
// the sign-in for no saved values.
function offeredClient(status: SignInStatus) {
  const offered =
    status.client?.method === "udap" ? status.udap?.offered : status.offered;
  return offered ? status.client : undefined;
}

/**
 * Shows who is signed in at the selected server, with a Sign out button. On a
 * server that needs no sign-in, shows the open scenario with a Leave scenario
 * button.
 */
export function SignedInUser() {
  const { serverUrl } = useFhirServer();
  const {
    server,
    query: { data: status },
  } = useSignInStatus(serverUrl);
  const required = useSignInRequired();
  const { openScenario, setOpenScenario } = useOpenScenario();
  const navigate = useNavigate();
  useReloadAtExpiry(server, status?.signedIn ? status.expiresAt : undefined);

  if (!status?.signedIn && required === false && openScenario) {
    return (
      <div className="flex items-center gap-2">
        <Badge variant="outline">Patient Access</Badge>
        <span className="font-mono text-xs text-muted-foreground">
          {`Patient/${openScenario.memberId}`}
        </span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setOpenScenario(undefined);
            void navigate({ to: "/" });
          }}
        >
          Leave scenario
        </Button>
      </div>
    );
  }
  if (server === undefined || !status?.signedIn) {
    return null;
  }
  return (
    <div className="flex items-center gap-2">
      {status.patient && <Badge variant="outline">Patient Access</Badge>}
      <span
        className="max-w-64 truncate text-xs text-muted-foreground"
        title={status.fhirUser}
      >
        {status.fhirUser
          ? `Signed in as ${status.fhirUser
              .replace(/\/_history\/[^/]+$/, "")
              .split("/")
              .slice(-2)
              .join("/")}`
          : "Signed in"}
      </span>
      <SignOutButton server={server} />
    </div>
  );
}
