# Da Vinci PDex FHIR Server

This is a reference implementation FHIR server targeting [Da Vinci PDex STU2.2](https://hl7.org/fhir/us/davinci-pdex/STU2.2/). It is built on the [HAPI FHIR JPA Starter Server](https://github.com/hapifhir/hapi-fhir-jpaserver-starter) and features a combined server and frontend in an [Nx](https://nx.dev) workspace.

It is publicly hosted in the HL7 Foundry at https://pdex-server.davinci.hl7.org

## Requirements

The FHIR server and frontend can be run independently or automatically bundled together with Docker.

- FHIR Server
  - Java 17+
  - Maven
- Frontend
  - Bun (preferred) or Node + npm

Instructions are written assuming the use of Bun, but npm should work similarly.

## Quick Start

The server and frontend can both be run in the local development configuration.

### Option 1: Run with Nx

To run both the server and frontend in development mode:

```bash
# Install workspace dependencies
bun install

# Start both the server and frontend
bun serve
```

### Option 2: Run Server and Frontend Separately

#### Start the FHIR server

```sh
cd server
mvn -Pjetty spring-boot:run
```

The FHIR endpoint will be available at http://localhost:8080/fhir

#### Start the frontend

```sh
cd frontend
bun install
bun dev
```

The frontend will be available at https://localhost:3000

### Option 3: Run with Docker

```sh
# Build the Docker image (this packages the frontend and server together)
docker build -t pdex-server .

# Run the container
docker run -p 8080:8080 pdex-server
```

The server and frontend will be available at http://localhost:8080. Note that this is the default HTTP configuration and will not use HTTPS so it will fail against the default FAST security server issuer when attempting to dynamically register a client. Changing the issuer to one that does not require this or putting this behind a reverse proxy are potential solutions. 

For an out of the box HTTPS configuration, use the Docker Compose setup described below.


### Option 4: Run with Docker Compose

An example Docker Compose for standing up the stack with an HTTPS configuration using Caddy as a reverse proxy is available in the `docker-compose.https.yml` file.

```sh
docker compose -f docker-compose.https.yml up
```

The server and frontend will be available at https://localhost


## Configuration

The settings are in `server/src/main/resources/application.yaml`. The settings of this project are under `app`. All other settings come from the [HAPI FHIR JPA Starter Server](https://github.com/hapifhir/hapi-fhir-jpaserver-starter) and are described in its documentation. Default overrides for HAPI settings are in `server/src/main/resources/application-default.yaml`.

A setting with one value can also be set with an environment variable: upper case, with `_` for each `.` and with no dashes. For example, `APP_AUTH_STATICTOKEN` sets `app.auth.static-token`.

### Authorization (`app.auth`)

| Property | Description | Default |
| --- | --- | --- |
| `enabled` | Turns on the bearer token check for FHIR requests. When `false`, the FHIR endpoint is open and the other `app.auth` settings have no effect. | `true` |
| `issuer` | URL of the authorization server. A token must be a signed JWT from this issuer. Required when `enabled` is `true`. | `https://udap-security.fast.hl7.org` |
| `audience` | The `aud` value that a token must hold. With no value, the server does not check the audience. | |
| `jwks-uri` | URL of the key set of the issuer. With no value, the server reads it from the OpenID discovery document of the issuer. | |
| `public-endpoints` | List of endpoints that need no token, in the form `Type`, `$operation`, or `Type/$operation`. | |
| `bypass-header` | Name of a request header. A request with this header skips the token check. The header value is not checked. | `X-Bypass-Auth` |
| `static-token` | A fixed value. A request with `Authorization: Bearer <value>` skips the token check. Use it for testing tools that accept a static token in place of an OAuth flow. | `bypass-auth` |

The capability statement, the `.well-known` documents, and paging requests never need a token.

> [!WARNING]
> A request that uses `bypass-header` or `static-token` gets full access, with no scope or patient limits. Remove both settings when the server must not be open to testers.

```sh
curl -H "Authorization: Bearer <static-token value>" http://localhost:8080/fhir/Patient
curl -H "X-Bypass-Auth: 1" http://localhost:8080/fhir/Patient
```

These features also need `app.auth.enabled: true`:

| Property | Description |
| --- | --- |
| `scopes.enabled` | Checks each FHIR request against the SMART scopes of the token. A patient scope limits the request to the records of that patient. Also turns on the Provider Access rules for result Groups and files and the Group search narrowing; the kick-off and status checks of the operations run also when it is off. |
| `smart.enabled` | Publishes `/fhir/.well-known/smart-configuration`, built from the discovery document of the issuer. `smart.capabilities` lists the capabilities to publish. |
| `udap.enabled` | Publishes the signed `/fhir/.well-known/udap` metadata. A list under `udap`, such as `grant-types-supported`, replaces the value from the issuer. |
| `udap.cert-file`, `udap.cert-password` | PKCS#12 file with the signing key and certificate chain for the UDAP metadata, and its password. The UDAP sign-in of the frontend uses the same certificate. The UDAP B2B client needs a second URI name in it. |
| `udap.fetch-cert` | With no `cert-file`, gets a certificate from `{issuer}/api/cert/generate` and saves it in the working directory. This assumes the use of the FAST security server. The certificate has two URI names: the base URL, and the base URL with `/b2b`, which is the client URI of the UDAP B2B client. Delete a saved certificate with only one name to fetch it again. |

### Frontend sign-in (`app.login`)

| Property | Description |
| --- | --- |
| `enabled` | Turns on the `/auth` server endpoints that the frontend uses to sign in to the selected FHIR server. The tokens stay in the server session, and only the token view (`token-view.enabled`) gives one to the browser. |
| `people.enabled` | Lists the Patient resources of this server for the patient select on the patient workflow scenario sign-in, and its Practitioner, PractitionerRole and provider Organization resources for the default values of the Provider Access token form. |
| `token-view.enabled` | Turns on `GET /auth/token`, which gives the access token that the session holds for the selected FHIR server, so that a tester can read it in the frontend. Default `true`. While it is on, each script of the page can request the token, so set it to `false` where the token must stay on the server. |
| `udap.client-name`, `udap.contact`, `udap.logo-uri` | Values that the app sends when it registers as a UDAP client. |
| `udap.scope` | The scope of the UDAP client registration. With no value, the app uses the scopes that the FHIR server publishes. |
| `udap.b2b-scope` | The scope of the UDAP B2B client registration, for the provider and payer tokens. With no value, the app uses the `system/` scopes that the FHIR server publishes, or the scope of the token request when there are none. |

### Provider match (`app.provider-match`)

| Property | Description |
| --- | --- |
| `reasons.enabled` | The manifest of a `$provider-member-match` job gets an `error` file with one OperationOutcome for each non-matched member, which states the reason. Default `true`. A reason tells the requester facts about a member, for example that a member id exists, so set it to `false` where a non-match must give no reason. |

### TLS (`app.ssl-verify`)

When `false`, the authorization features accept any TLS certificate from the issuer and the other hosts that they call. Use it only with a local issuer that has a self-signed certificate. The default is `false`.
