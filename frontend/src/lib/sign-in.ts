import { queryOptions } from "@tanstack/react-query";
import type { FhirError } from "@/hooks/use-fhir-api";
import {
  type B2bObject,
  DEFAULT_B2B_SCOPES,
  isB2bObject,
} from "@/lib/b2b-token";
import { APP_REQUEST_HEADER, readStoredRecord } from "@/lib/fhir-config";

export const DEFAULT_SIGN_IN_SCOPE =
  "openid fhirUser launch/patient patient/*.cruds";

/** `client` uses a typed client id and secret. `udap` uses the certificate of this app. */
export type SignInMethod = "client" | "udap";

/** The UDAP sign-in of the FHIR server. The endpoints are the signed values of its UDAP metadata. */
export interface UdapStatus {
  offered: boolean;
  /** Why the server offers no UDAP sign-in. */
  reason?: string;
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
  registrationEndpoint?: string;
  /** The URI of this app in its certificate. */
  clientUri?: string;
}

/** The UDAP B2B token (client credentials) of the FHIR server. */
export interface UdapB2bStatus {
  offered: boolean;
  /** Why the server offers no B2B token. */
  reason?: string;
  tokenEndpoint?: string;
  registrationEndpoint?: string;
  /** The URI of the B2B client of this app in its certificate. */
  clientUri?: string;
}

/** Who a B2B token is for. */
export type B2bScenario = "provider" | "payer";

/** The answer of `GET /auth/status`. It never holds a token, a code, or a secret. */
export interface SignInStatus {
  offered: boolean;
  /** Why the server does not offer sign-in. */
  reason?: string;
  /** True when a URL of the sign-in uses plain `http` on a host that is not local. */
  plainHttp?: boolean;
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
  capabilities?: string[];
  signedIn: boolean;
  /** The granted scope. */
  scope?: string;
  patient?: string;
  fhirUser?: string;
  /** ISO-8601 instant. */
  expiresAt?: string;
  /** True when a `patient/` scope is granted and the token response names no patient. */
  patientMissing?: boolean;
  /**
   * Present when this app has a certificate and the server answers the UDAP
   * metadata request with a status other than 404 or 204.
   */
  udap?: UdapStatus;
  /** Absent in the early answer for a plain `http` server. */
  udapB2b?: UdapB2bStatus;
  /** How the token was obtained. Present while signed in. */
  grant?: "authorization_code" | "client_credentials";
  /** Present for a B2B token. An older server gives none, which counts as `provider`. */
  scenario?: B2bScenario;
  /** The `hl7-b2b` object as sent. Present for a B2B token requested with an object. */
  hl7B2b?: unknown;
  /** The client values that the session holds for this server. It never has the secret. */
  client?:
    | {
        method: "client";
        clientId: string;
        scope: string;
        /** True when the saved client values have a client secret. */
        hasSecret: boolean;
      }
    | { method: "udap"; scope: string };
  /** Why the last sign-in failed. The server sends it one time. */
  error?: string;
}

/** The client values that the server keeps in the session for `server`. */
export interface ClientValues {
  server: string;
  method: "client";
  clientId: string;
  /**
   * Empty keeps the saved secret when the saved client id is equal. Else empty
   * saves a public client.
   */
  clientSecret: string;
  scope: string;
}

/**
 * The UDAP values for `server`. A save of these values keeps the client id and
 * the secret that the session holds for `server`.
 */
export interface UdapValues {
  server: string;
  method: "udap";
  scope: string;
}

/** The sign-in uses the client values that the session holds for `server`. */
export interface SignInRequest {
  server: string;
  /**
   * The endpoints of the status that the app shows. The server refuses the
   * sign-in with 409 when its own read of the endpoints gives other values.
   */
  authorizationEndpoint: string;
  tokenEndpoint: string;
  /** Only for a UDAP sign-in. */
  registrationEndpoint?: string;
  /** `Patient/<id>` or `Practitioner/<id>`. The server adds it to the authorize request as `login_hint`. */
  loginHint?: string;
  /** True adds `hl7fast_signin=auto` to the authorize request. It needs `loginHint`. */
  skipForm?: boolean;
  /** The scope of this sign-in in place of the saved scope. It needs `loginHint`. */
  scope?: string;
}

/** The body of `POST /auth/b2b`. */
export interface B2bTokenRequest {
  server: string;
  scenario: B2bScenario;
  scope: string;
  /** The endpoints of the status that the app shows. The server refuses the request with 409 when they differ. */
  tokenEndpoint: string;
  registrationEndpoint: string;
  /** Sent as it is. Absent sends no `extensions` claim. */
  hl7B2b?: B2bObject;
}

/** The answer of `POST /auth/b2b`. */
export interface B2bToken {
  scope: string;
  /** ISO-8601 instant. */
  expiresAt?: string;
}

/** A Practitioner, a Patient or an Organization of the FHIR server of this app, as `GET /auth/people` gives it. */
export interface Person {
  id: string;
  name: string;
  /** Absent when the resource has no NPI. */
  npi?: string;
  /** Practitioner only: the id of the listed Organization that the Practitioner represents. Absent when none. */
  organization?: string;
}

/** The answer of `GET /auth/people`. */
export interface People {
  practitioners: Person[];
  patients: Person[];
  /** Absent when the server does not give it. */
  organizations?: Person[];
  /** Absent when the server does not give it. */
  payers?: Person[];
}

interface StoredSignInFields {
  clientId: string;
  scope: string;
  method?: SignInMethod;
}

/** The server of this app offers sign-in only together with its proxy. */
export function isSignInAvailable(): boolean {
  return Boolean(window.APP_CONFIG?.proxy && window.APP_CONFIG.login);
}

/** Sends a GET, or a POST of `body` as JSON, with the marker of the app. */
async function authFetch(
  path: string,
  body?: object,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers({ [APP_REQUEST_HEADER]: "1" });
  if (body) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(
    path,
    body
      ? { method: "POST", headers, body: JSON.stringify(body) }
      : { ...init, headers },
  );
  if (!response.ok) {
    // The server gives the reason as plain text
    const reason = await response.text().catch(() => "");
    const error: FhirError = new Error(
      reason.trim() || `${response.status} ${response.statusText}`,
    );
    error.status = response.status;
    error.url = path;
    error.method = body ? "POST" : "GET";
    throw error;
  }
  return response;
}

export async function getSignInStatus(server: string): Promise<SignInStatus> {
  const response = await authFetch(
    `/auth/status?server=${encodeURIComponent(server)}`,
  );
  return response.json();
}

export async function getPeople(): Promise<People> {
  const response = await authFetch("/auth/people");
  return response.json();
}

export const peopleQuery = queryOptions({
  queryKey: ["auth", "people"],
  queryFn: getPeople,
});

/** Sends the client values to the server, which keeps them in the session. */
export async function saveClient(
  values: ClientValues | UdapValues,
): Promise<void> {
  await authFetch("/auth/client", values);
}

/** Starts a sign-in and gives the URL of the authorization server to open. */
export async function startSignIn(request: SignInRequest): Promise<string> {
  const response = await authFetch("/auth/login", request);
  const { authorizeUrl } = await response.json();
  return authorizeUrl;
}

/** Requests a client credentials token. A refusal is an error with the text of the server. */
export async function requestB2bToken(
  request: B2bTokenRequest,
): Promise<B2bToken> {
  const response = await authFetch("/auth/b2b", request);
  return response.json();
}

/**
 * Reads the access token of the session for `server`. It does not go through
 * the FHIR request log, and the caller must not store the token.
 */
export async function getToken(server: string): Promise<string> {
  // A cached answer could hold an old token
  const response = await authFetch(
    `/auth/token?server=${encodeURIComponent(server)}`,
    undefined,
    { cache: "no-store" },
  );
  const { accessToken } = await response.json();
  if (typeof accessToken !== "string") {
    throw new Error("The answer has no access token");
  }
  return accessToken;
}

export async function signOut(server: string): Promise<void> {
  await authFetch("/auth/logout", { server });
}

const SIGN_IN_STORAGE_KEY = "fhir-sign-in";

/** The client id, the scope, and the method last used for `server`. */
export function getStoredSignInFields(server: string): StoredSignInFields {
  const entry = readStoredRecord(SIGN_IN_STORAGE_KEY)[server] as
    | { clientId?: unknown; scope?: unknown; method?: unknown }
    | null
    | undefined;
  return {
    clientId: typeof entry?.clientId === "string" ? entry.clientId : "",
    scope:
      typeof entry?.scope === "string" && entry.scope
        ? entry.scope
        : DEFAULT_SIGN_IN_SCOPE,
    method:
      entry?.method === "client" || entry?.method === "udap"
        ? entry.method
        : undefined,
  };
}

/**
 * Keeps the client id, the scope, and the method for `server`. Only these
 * three fields go into storage, so the client secret is never stored.
 */
export function setStoredSignInFields(
  server: string,
  { clientId, scope, method }: Required<StoredSignInFields>,
): void {
  const record = readStoredRecord(SIGN_IN_STORAGE_KEY);
  record[server] = { clientId, scope, method };
  localStorage.setItem(SIGN_IN_STORAGE_KEY, JSON.stringify(record));
}

const B2B_STORAGE_KEYS: Record<B2bScenario, string> = {
  provider: "fhir-b2b-token",
  payer: "fhir-b2b-token-payer",
};

/** The values of a B2B token card. They hold no secret. */
export interface StoredB2bFields {
  scope: string;
  /** False sends no `hl7-b2b` object. */
  sendObject: boolean;
  /** Undefined when nothing usable is stored. The form then starts from defaults. */
  hl7B2b: B2bObject | undefined;
}

export function getStoredB2bFields(
  server: string,
  scenario: B2bScenario,
): StoredB2bFields {
  const entry = readStoredRecord(B2B_STORAGE_KEYS[scenario])[server] as
    | { scope?: unknown; sendObject?: unknown; hl7B2b?: unknown }
    | null
    | undefined;
  return {
    scope:
      typeof entry?.scope === "string" && entry.scope
        ? entry.scope
        : DEFAULT_B2B_SCOPES[scenario],
    sendObject: entry?.sendObject !== false,
    // An object with no organization_id does not count, so the form starts from the defaults
    hl7B2b:
      isB2bObject(entry?.hl7B2b) &&
      typeof entry.hl7B2b.organization_id === "string" &&
      entry.hl7B2b.organization_id !== ""
        ? entry.hl7B2b
        : undefined,
  };
}

export function setStoredB2bFields(
  server: string,
  scenario: B2bScenario,
  fields: StoredB2bFields,
): void {
  const record = readStoredRecord(B2B_STORAGE_KEYS[scenario]);
  record[server] = fields;
  localStorage.setItem(B2B_STORAGE_KEYS[scenario], JSON.stringify(record));
}
