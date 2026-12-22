# Agent guide

Reference implementation of [Da Vinci PDex STU2.2](https://hl7.org/fhir/us/davinci-pdex/STU2.2/) on FHIR R4: a FHIR server and a frontend to test it. `README.md` tells how to run and configure it. This file tells how the code behaves and which rules it follows.

When a change alters something described here, update the passage in the same change. Keep each passage short.

## Layout

- `server/`: HAPI FHIR JPA starter, Java 17. Our code is in `com.lantanagroup.pdex`. `ca.uhn.fhir.jpa.starter` is the upstream starter.
- `frontend/`: React, TanStack Router and Query, Tailwind. `src/routeTree.gen.ts` is generated.
- `server/src/main/resources/ig-examples`: examples from the IG only.
- `server/src/main/resources/test-data`: our own seed resources, and the only place for them.

Our settings are under `app` in `application.yaml`. Our overrides of the HAPI settings are in `application-default.yaml`.

## Checks

```sh
# in frontend/
bun run check
bunx tsc --noEmit -p tsconfig.json
bun run test

# in server/: unit tests, then one integration test
mvn test -Dtest='com/lantanagroup/pdex/**/*Test' -Dsurefire.failIfNoSpecifiedTests=false
mvn test-compile failsafe:integration-test failsafe:verify -Dit.test=DavinciDataExportIT -Dfailsafe.failIfNoSpecifiedTests=false
```

## Server

The IG decides the behavior. When the IG and base FHIR differ, follow the IG. `PdexServerCustomizer` registers the operations.

### Async operations

`$provider-member-match` and `$davinci-data-export` follow the Bulk Data pattern: the POST gives 202 with a `Content-Location`, and `<operation>-poll-status` gives the progress, the manifest, or a cancel with DELETE. Each one is a HAPI batch2 job. `common/AsyncJobStatus` answers the status requests of both.

### Provider match: `providermembermatch/`

`POST Group/$provider-member-match` puts each member in one result Group: matched, not matched, or consent constrained. A match needs an active attestation that shares an NPI with a treatment relationship Group of the payer. The payer is the first `CoverageToMatch.payor` that names an Organization of this server. The matched Group is always returned, also with no member. The manifest `error` file has one OperationOutcome for each non-matched member, with the reason in `diagnostics` and the path of its MemberBundle in `expression`. The IG defines no reason code, so this follows the Bulk Data pattern. `app.provider-match.reasons.enabled: false` turns it off.

### Provider export: `export/`

`POST Group/[id]/$davinci-data-export` exports the members of a matched Group.

- The Group must have the `pdex-provider-member-match` profile in `meta.profile`. The IG names the profile, not `Group.code`, as the discriminator. Any other Group gives 400.
- `exportType` is required and takes the three `provider-*` values. `provider-delta` also needs `_since`.
- The opt-out is checked again when the job runs. An opted-out member gives no data, and the manifest `error` file has an entry for that member.
- A record that also belongs to an opted-out second person is left out.
- Claims go out in a non-financial form (`NonFinancialClaim`).
- The generic `Group/[id]/$export` gives 400 on a Group with a Provider Access profile (`ProviderAccessGroupExportBlock`).
- For a request with claims, the Group must hold the owner identifier of the request (see Provider tokens).

### Provider tokens

`common/ProviderAccessOwner` holds each rule. The owner value is the `organization_id` claim: a non-blank string of at most 200 characters, or the request has none.
- The jobs put the owner on the job, as a `Group.identifier` with system `urn:ietf:rfc:3986` on each result Group, in `characteristic.valueReference` of the matched Group, and as a `meta.security` label on each result file. The IG names these two Group elements for the requesting provider, and `managingEntity` is the payer. A second label names the type that a token must cover to read the file.
- `ScopeAuthorizationInterceptor` puts the Provider Access rule before the scope rules. It refuses a result Group or file of another owner, a file of a type that the token does not cover, and each write of a result. The owner reads its files with no `Binary` scope.
- A Group search gets the owner identifier as a search parameter. A search only for the treatment relationship profile (each `_profile` value, no modifier) gets the NPI of the token as the managing payer in its place, so a payer finds its own lists and a provider finds none. Any other `_profile` value keeps the owner identifier, because the result Groups of each provider also name the payer in `managingEntity`. `AsyncJobStatus` gives 404 for a job of another owner, then 403 when the token does not cover the types of the job. A `system/` scope on `Group` covers both status operations.
- A type is covered by a `system/` scope of the type or of `*` with the letter `r`. The export writes only the covered types.
- The Group and file rules and the Group search narrowing are part of the scope rules, and are off with `app.auth.scopes.enabled: false`. The kick-off and status checks run for each request with claims.
- A request with no claims has none of these limits.
- Limits: a plain FHIR request follows the scope rule only, so a payer can read or change the treatment relationship list of another payer by its id, and read it with `_revinclude` or with a search in a batch. A later search page needs no token and is not checked, and HAPI's own operations are not checked against these rules.

### Opt-out rule

`common/ProviderAccessOptOut` decides for match and export. Of the active provider-access Consents for the payer that are in force, the one with the newest `provision.period.start` decides. The save time only breaks a tie. `sharingState` in `frontend/src/lib/member-record.ts` is the same rule for the patient pages, so change both together.

### Provider token in the sign-in component: `login/`

`POST /auth/b2b` gets a UDAP B2B token (`client_credentials`) for a target server. The B2B client is a second registration with its own client URI, the second URI name of the certificate. The `hl7-b2b` object goes into the client assertion as the tester sent it, with no check. The session holds one token set for each target, and a B2B token has no refresh. The request names the scenario, `provider` (the default) or `payer`. The session keeps it and `GET /auth/status` gives it. It selects the pages and gives no access. The patient sign-in and its registration scope do not change with it.

`GET /auth/token` gives the access token that the session holds for a target server, for the "View token" dialog. It is the only answer that holds a token, and `GET /auth/status` never does. `app.login.token-view.enabled: false` turns it off. While it is on, each script of the page can request the token.

### Not reworked yet

`$member-match` and `$bulk-member-match` have not been checked against STU2.2. Do not use them as a pattern. The payer-to-payer flow has no design yet.

## Frontend

A testing tool for testers and developers, not a product for patients or providers. It can target any FHIR server, not only ours.

- Show FHIR ids, codes and references as they are. Do not use "my" or "your", and do not put IG requirement ids in page text or server messages.
- Routes go by persona: `/patient` (record, prior authorizations, consent), `/provider` (match, then export from `/provider/groups/[id]`) and `/payer` (treatment relationship lists).
- The Provider Access card on the sign-in page requests a B2B token. A session with that token is the provider scenario. For the server of this app, the card starts with a complete `hl7-b2b` object from `GET /auth/people`: a provider Organization and a Practitioner that a PractitionerRole links, with their NPIs. One select gives each such pair, and each provider Organization with no linked Practitioner. The tester can change each value. One button shows the fields and the JSON of the object. They start hidden only when the object is exactly one that the select gives. A new token and the sign-out load the page again, so that no data of the first organization stays in memory.
- The Treatment Relationships card requests a B2B token for a payer Organization, with a write scope on Group. It is the same form with its own stored fields. `GET /auth/people` gives the payer with the most lists first, and the card starts with it.
- The `/payer` page changes the Groups that the match reads: who treats a member. Each button is one `PUT` with `If-Match`, and other elements of the Group stay as they are. A payer has one list for each member. The page checks this when the patient is picked, so two sessions that create a list at the same time can make two, and the match counts both. "Add provider" does not offer a provider that is in the list, active or not, because a second active entry keeps the match after a "Deactivate". The same holds for a clinician whose NPIs are all in the list through other entries. A PractitionerRole with an organization that the list does not have stays available, because the match also counts the NPI of the organization. This dialog gets the NPIs with `_include=PractitionerRole:practitioner`, so the token needs a scope on Practitioner with the letter `s`, else the PractitionerRole table gets a 403. The JSON editor can add any entry. The page writes the profile with no version, because the match and the search do not find a versioned one. A list that names its payer only by an identifier counts in the match, but the page does not find it. It never uses the bypass header. The JSON editor is locked while a save runs, and a refused save keeps its text. A list with `active: false` is marked, because the match ignores it.
- A 401 on a FHIR read, or on any mutation of the app, makes `SignInGate` check the sign-in again. The sign-in page then takes the place of the page only when the session is gone. While the sign-in page shows, the URL is `/`.
- The match page takes the NPI defaults of the attestation from the `hl7-b2b` object of the session: `subject_id` and `organization_id`. A session with no object, on the server of this app, takes the default requester of the card. The draft of the request and the job lists of the match and export pages belong to one server and one requester. A job of another requester stays in `sessionStorage` and is not listed.
- The match form warns when a member lacks an element that the profiles of the request require, and it still sends the request. `missingElements` in `src/lib/provider-match.ts` holds these rules. A warning states a fact about the request, not what a server does. The check covers only those elements and is not a validator.
- The match result lists the issues of the manifest `error` files in a table (`ErrorIssues` in `components/async-job/`). It shows them as sent and does not join an issue to a Group member.
- For a provider session the header shows the `organization_name` and the NPI of the `organization_id` of the `hl7-b2b` object, with the full `organization_id` in the title. An `organization_id` in another form shows as sent.
- The header has a "View token" button for a signed-in session. The dialog requests the token when it opens and holds it only while it is open. The token never goes into browser storage, the query cache or the request log.
- Do not write resource ids or expected results of the seed data in the code. Read them from the target server.
- Show request and response bodies in Monaco. The request editor must be able to send invalid requests.
- Send FHIR requests through `src/hooks/use-fhir-api.ts`, so that they get the headers and show in the request log.
- Use the shared pieces: `usePagedSearch` for paging, `reportRequestError` and `QueryError` for errors, `useAsyncJob` and `components/async-job/` for jobs and their files.

## Code rules

- Comments explain why, not what. Write them in plain technical English.
- A new operation rule gets a server test. A new `app` setting gets a line in `application.yaml` next to the related settings and a row in `README.md`.
