# Agent guide

Reference implementation of [Da Vinci PDex STU2.2](https://hl7.org/fhir/us/davinci-pdex/STU2.2/) on FHIR R4: a FHIR server and a frontend to test it. `README.md` tells how to run and configure it.

This file holds only the rules and traps that the code does not show. Correct a line in the change that makes it wrong. Add one only when a reader would break something without it. Keep the file under 1000 words.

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

When the IG and base FHIR differ, follow the IG.

- `$provider-member-match` and `$davinci-data-export` follow the Bulk Data pattern, each as a HAPI batch2 job.
- `$member-match` and `$bulk-member-match` have not been checked against STU2.2. Do not use them as a pattern.

### Provider match: `providermembermatch/`

- A match needs an active attestation that shares an NPI with a treatment relationship Group of the payer. The payer is the first `CoverageToMatch.payor` that names an Organization of this server.

### Provider export: `export/`

- The Group must have the `pdex-provider-member-match` profile. The IG names the profile, not `Group.code`, as the discriminator.
- The opt-out is checked again when the job runs. A record that also belongs to an opted-out second person is left out.

### Opt-out rule

`common/ProviderAccessOptOut` decides for match and export: of the active provider-access Consents for the payer that are in force, the one with the newest `provision.period.start`. `sharingState` in `frontend/src/lib/member-record.ts` is the same rule, so change both together.

### Provider tokens

`common/ProviderAccessOwner` holds the rules. The owner of a result is the `organization_id` claim of the token.

- The jobs write the owner on each result Group and file. The IG names `Group.identifier` and `characteristic.valueReference` for the requesting provider, and `managingEntity` is the payer.
- `ScopeAuthorizationInterceptor` puts the Provider Access rule before the scope rules. Only the owner reads a result, only for the types that the token covers, and a write of a result is refused.
- A Group search is narrowed to the owner. One only for the treatment relationship profile is narrowed to the payer with the NPI of the token.
- A request with no claims has none of these limits. `app.auth.scopes.enabled: false` turns off the Group, file and search rules, but not the checks of the kick-off and the status.
- Known limits: a payer can read or change the treatment relationship list of another payer by its id, and read it with `_revinclude` or with a search in a batch. A later search page and HAPI's own operations are not checked.

### Sign-in component: `login/`

- `POST /auth/b2b` sends the `hl7-b2b` object as the tester wrote it, with no check. The B2B client is a second registration, with the second URI name of the certificate.
- `GET /auth/token` is the only answer that holds a token. While `app.login.token-view.enabled` is on, each script of the page can request it.

## Frontend

A tool for testers and developers, not for patients or providers. It can target any FHIR server, not only ours.

- Show FHIR ids, codes and references as they are. Do not use "my" or "your", and do not put IG requirement ids in page text or server messages.
- Do not write resource ids or expected results of the seed data in the code. Read them from the target server.
- Show request and response bodies in Monaco. A tester must be able to send an invalid request, so a warning never blocks it.
- Routes go by persona: `/patient`, `/provider` and `/payer`. While the sign-in page shows, the URL is `/`.
- The access token never goes into browser storage, the query cache or the request log.
- A new token and the sign-out load the page again, so that no data of the first organization stays. The match draft and the job lists belong to one server and one requester.
- No page depends on the bypass header.

### Treatment relationship lists: `/payer`

- "Add provider" leaves out a provider that is in the list, active or not, because a second active entry keeps the match after a "Deactivate". A PractitionerRole with an organization that is not in the list stays available, because the match also counts the NPI of the organization.
- The provider picker uses `_include=PractitionerRole:practitioner`, so the token needs a scope on Practitioner with the letter `s`.
- Known limits: two sessions can create two lists for one member, and the page does not find a list that names its payer only by an identifier. The match counts all of them.

### Shared pieces

- Send each FHIR request through `src/hooks/use-fhir-api.ts`, so that it shows in the request log.
- `usePagedSearch` and `PagedTable` for paging, `useAsyncJob` and `components/async-job/` for jobs, `CopyButton` for the clipboard, `sonner` for toasts.
- `reportRequestError` gives a toast for each failed request. A read that shows its error in the page with `QueryError` turns it off with `meta: { handledErrors: "all" }`, and `usePagedSearch` does this itself. The Consent saves keep the toast, because their error text can be out of view.
- Red text uses `destructive-text`, and `destructive` is for fills and edges. A button in a row has `size="xs"`.

## Code rules

- Comments explain why, not what. Write them in plain technical English.
- A new operation rule gets a server test. A new `app` setting gets a line in `application.yaml` next to the related settings and a row in `README.md`.
