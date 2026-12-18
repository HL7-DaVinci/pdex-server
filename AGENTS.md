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

`POST Group/$provider-member-match` puts each member in one result Group: matched, not matched, or consent constrained. A match needs an active attestation that shares an NPI with a treatment relationship Group of the payer. The payer is the first `CoverageToMatch.payor` that names an Organization of this server. The matched Group is always returned, also with no member.

### Provider export: `export/`

`POST Group/[id]/$davinci-data-export` exports the members of a matched Group.

- The Group must have the `pdex-provider-member-match` profile in `meta.profile`. The IG names the profile, not `Group.code`, as the discriminator. Any other Group gives 400.
- `exportType` is required and takes the three `provider-*` values. `provider-delta` also needs `_since`.
- The opt-out is checked again when the job runs. An opted-out member gives no data, and the manifest `error` file has an entry for that member.
- A record that also belongs to an opted-out second person is left out.
- Claims go out in a non-financial form (`NonFinancialClaim`).
- The generic `Group/[id]/$export` gives 400 on a Group with a Provider Access profile (`ProviderAccessGroupExportBlock`).
- Limit: the export does not check which provider asks for the Group.

### Opt-out rule

`common/ProviderAccessOptOut` decides for match and export. Of the active provider-access Consents for the payer that are in force, the one with the newest `provision.period.start` decides. The save time only breaks a tie. `sharingState` in `frontend/src/lib/member-record.ts` is the same rule for the patient pages, so change both together.

### Not reworked yet

`$member-match` and `$bulk-member-match` have not been checked against STU2.2. Do not use them as a pattern. The payer-to-payer flow has no design yet.

## Frontend

A testing tool for testers and developers, not a product for patients or providers. It can target any FHIR server, not only ours.

- Show FHIR ids, codes and references as they are. Do not use "my" or "your", and do not put IG requirement ids in page text or server messages.
- Routes go by persona: `/patient` (record, prior authorizations, consent) and `/provider` (match, then export from `/provider/groups/[id]`).
- Do not write resource ids or expected results of the seed data in the code. Read them from the target server.
- Show request and response bodies in Monaco. The request editor must be able to send invalid requests.
- Send FHIR requests through `src/hooks/use-fhir-api.ts`, so that they get the headers and show in the request log.
- Use the shared pieces: `usePagedSearch` for paging, `reportRequestError` and `QueryError` for errors, `useAsyncJob` and `components/async-job/` for jobs and their files.

## Code rules

- Comments explain why, not what. Write them in plain technical English.
- A new operation rule gets a server test. A new `app` setting gets a line in `application.yaml` next to the related settings and a row in `README.md`.
