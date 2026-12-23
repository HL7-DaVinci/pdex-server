import { useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { B2bTokenForm } from "@/components/b2b-token-form";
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
import { TokenDialog } from "@/components/token-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  patientCountKey,
  useRequiresAuthorization,
} from "@/hooks/use-clinical-api";
import { useFhirServer } from "@/hooks/use-fhir-server";
import { type OpenScenario, useOpenScenario } from "@/hooks/use-open-scenario";
import { isB2bObject, npiFromIdentifier } from "@/lib/b2b-token";
import {
  type B2bScenario,
  getStoredSignInFields,
  type SignInStatus,
} from "@/lib/sign-in";

interface SignInGateProps {
  children: ReactNode;
  onOpenSettings: () => void;
}

/**
 * True while the selected server requires a sign-in, and undefined until the
 * deciding answer arrives. A 401 answer to the Patient count request decides.
 * On the server of this app, a signed-in status gives false and no count
 * request is sent. A signed-out status does not decide, because that server
 * can run with no authorization.
 */
export function useSignInRequired(): boolean | undefined {
  const { serverUrl } = useFhirServer();
  const { server, query: statusQuery } = useSignInStatus(serverUrl);
  const ownServer = server === "/fhir";
  const signedIn = statusQuery.data?.signedIn === true;
  const authorization = useRequiresAuthorization(
    !ownServer || (statusQuery.isFetched && !signedIn),
  );
  if (
    ownServer
      ? !statusQuery.isFetched || (!signedIn && authorization.isPending)
      : authorization.isLoading
  ) {
    return undefined;
  }
  return ownServer && signedIn ? false : authorization.data === true;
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
  const navigate = useNavigate();
  const href = useLocation({ select: (location) => location.href });

  // The sign-in page takes the place of each page, so its URL is the root. The
  // Back button can bring an old URL back while it shows.
  useEffect(() => {
    if (required === true && href !== "/") {
      void navigate({ to: "/", replace: true });
    }
  }, [required, href, navigate]);

  // A 401 on a later FHIR request or on a write, for example after the token
  // expired, repeats the decision. On the server of this app, the gate reads the
  // sign-in status again only while the status is signed in. A read while
  // signed out removes the one-time error. In all other cases, the gate
  // repeats the count request if its last answer was not 401.
  useEffect(() => {
    const countKey = patientCountKey(serverUrl);
    const decideAgain = () => {
      const statusKey = signInStatusKey(server);
      if (
        ownServer &&
        queryClient.getQueryData<SignInStatus>(statusKey)?.signedIn === true
      ) {
        void queryClient.invalidateQueries({ queryKey: statusKey });
      } else if (queryClient.getQueryData(countKey) !== true) {
        void queryClient.invalidateQueries({ queryKey: countKey });
      }
    };
    const stopQueries = queryClient.getQueryCache().subscribe((event) => {
      if (
        event.type === "updated" &&
        event.action.type === "error" &&
        event.action.error?.status === 401 &&
        event.query.queryKey[0] === "fhir"
      ) {
        decideAgain();
      }
    });
    const stopMutations = queryClient.getMutationCache().subscribe((event) => {
      if (
        event.type === "updated" &&
        event.action.type === "error" &&
        event.action.error?.status === 401
      ) {
        decideAgain();
      }
    });
    return () => {
      stopQueries();
      stopMutations();
    };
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
        {error && (
          <p className="px-6 pt-4 text-sm text-destructive-text">{error}</p>
        )}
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
        <p className="text-sm text-destructive-text">{INSECURE_PAGE}</p>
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
          <p className="text-sm text-destructive-text">{status.reason}</p>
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
  const b2bCard = (scenario: B2bScenario) =>
    server !== undefined && status?.udapB2b?.offered ? (
      <B2bTokenForm
        key={server}
        server={server}
        scenario={scenario}
        offer={status.udapB2b}
        withPeople={ownServer && window.APP_CONFIG?.login?.people === true}
      />
    ) : (
      <>
        <p className="text-sm">
          {status?.udapB2b?.reason ??
            "The app found no B2B token for this server."}
        </p>
        {ownServer && scenario === "provider" && (
          <p className="text-sm">
            For the server of this app, add its bypass header (
            <code>app.auth.bypass-header</code>, default{" "}
            <code>X-Bypass-Auth</code>) as a custom header in the settings.
          </p>
        )}
      </>
    );
  return (
    <div className="p-6 space-y-3 max-w-xl">
      <h2>Sign in</h2>
      <p className="text-sm text-muted-foreground">
        This FHIR server requires authorization.
      </p>
      <ScenarioChooser provider={b2bCard("provider")} payer={b2bCard("payer")}>
        {picker ? (
          <PatientPicker server={server} status={status} udapScope={udapScope}>
            {signIn}
          </PatientPicker>
        ) : (
          signIn
        )}
      </ScenarioChooser>
      {status?.udap?.offered === false && (
        <p className="text-sm text-destructive-text">{status.udap.reason}</p>
      )}
      {status?.error && (
        <p className="text-sm text-destructive-text">{status.error}</p>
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

const SCENARIO_NAMES: Record<OpenScenario["scenario"], string> = {
  patient: "Patient Access",
  provider: "Provider Access",
  payer: "Treatment Relationships",
};

function ScenarioBadge({ scenario }: { scenario: OpenScenario["scenario"] }) {
  return <Badge variant="outline">{SCENARIO_NAMES[scenario]}</Badge>;
}

/**
 * The organization of a B2B token, from the `hl7-b2b` object as the app sent
 * it: the `organization_name` when there is one, then the `organization_id`,
 * short for an NPI. The title holds the full `organization_id`.
 */
function OrganizationLabel({ hl7B2b }: { hl7B2b: unknown }) {
  const object = isB2bObject(hl7B2b) ? hl7B2b : undefined;
  const sent = object?.organization_id;
  const id =
    sent === undefined || typeof sent === "string"
      ? sent
      : JSON.stringify(sent);
  const npi = npiFromIdentifier(sent);
  const name = object?.organization_name;
  const missing = object ? "No organization_id sent" : "No hl7-b2b object sent";
  return (
    <span
      className="flex min-w-0 max-w-96 items-baseline gap-2 overflow-hidden text-xs whitespace-nowrap text-muted-foreground"
      title={id ?? missing}
    >
      {id === undefined ? (
        <span className="truncate font-mono">{missing}</span>
      ) : (
        <>
          {typeof name === "string" && name.trim() !== "" && (
            // Below xl there is no room for both; from xl up, the large factor makes the name give way first
            <span className="hidden min-w-0 shrink-[999] truncate xl:inline">
              {name}
            </span>
          )}
          <span className="min-w-0 truncate font-mono">
            {npi ? `NPI ${npi}` : id}
          </span>
        </>
      )}
    </span>
  );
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
        <ScenarioBadge scenario={openScenario.scenario} />
        {openScenario.scenario === "patient" && (
          <span className="font-mono text-xs text-muted-foreground">
            {`Patient/${openScenario.memberId}`}
          </span>
        )}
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
  const tokenView = window.APP_CONFIG?.login?.tokenView === true;
  if (status.grant === "client_credentials") {
    return (
      <div className="flex min-w-0 items-center gap-2">
        <ScenarioBadge scenario={status.scenario ?? "provider"} />
        <OrganizationLabel hl7B2b={status.hl7B2b} />
        {tokenView && <TokenDialog server={server} />}
        <SignOutButton server={server} reloadPage />
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2">
      {status.patient && <ScenarioBadge scenario="patient" />}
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
      {tokenView && <TokenDialog server={server} />}
      <SignOutButton server={server} />
    </div>
  );
}
