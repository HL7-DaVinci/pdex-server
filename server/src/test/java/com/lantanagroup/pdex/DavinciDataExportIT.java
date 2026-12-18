package com.lantanagroup.pdex;

import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

import org.apache.http.client.methods.CloseableHttpResponse;
import org.apache.http.client.methods.HttpDelete;
import org.apache.http.client.methods.HttpGet;
import org.apache.http.client.methods.HttpPost;
import org.apache.http.entity.ContentType;
import org.apache.http.entity.StringEntity;
import org.apache.http.impl.client.CloseableHttpClient;
import org.apache.http.impl.client.HttpClients;
import org.apache.http.util.EntityUtils;
import org.hl7.fhir.r4.model.Bundle;
import org.hl7.fhir.r4.model.CanonicalType;
import org.hl7.fhir.r4.model.CodeableConcept;
import org.hl7.fhir.r4.model.Coding;
import org.hl7.fhir.r4.model.Condition;
import org.hl7.fhir.r4.model.Consent;
import org.hl7.fhir.r4.model.Consent.ConsentProvisionType;
import org.hl7.fhir.r4.model.Coverage;
import org.hl7.fhir.r4.model.DateTimeType;
import org.hl7.fhir.r4.model.Device;
import org.hl7.fhir.r4.model.Encounter;
import org.hl7.fhir.r4.model.Enumerations;
import org.hl7.fhir.r4.model.ExplanationOfBenefit;
import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.InstantType;
import org.hl7.fhir.r4.model.MedicationRequest;
import org.hl7.fhir.r4.model.Money;
import org.hl7.fhir.r4.model.Observation;
import org.hl7.fhir.r4.model.OperationOutcome;
import org.hl7.fhir.r4.model.Organization;
import org.hl7.fhir.r4.model.Parameters;
import org.hl7.fhir.r4.model.Patient;
import org.hl7.fhir.r4.model.Practitioner;
import org.hl7.fhir.r4.model.Provenance;
import org.hl7.fhir.r4.model.Reference;
import org.hl7.fhir.r4.model.Resource;
import org.hl7.fhir.r4.model.StringType;
import org.hl7.fhir.r4.model.UriType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import ca.uhn.fhir.batch2.api.IJobMaintenanceService;
import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.starter.Application;
import ca.uhn.fhir.rest.client.api.IGenericClient;
import ca.uhn.fhir.rest.client.api.ServerValidationModeEnum;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, classes = {Application.class}, properties = {
    "spring.datasource.url=jdbc:h2:mem:dbr4-davinci-data-export",
    "hapi.fhir.fhir_version=r4",
    "hapi.fhir.cr.enabled=false",
    "hapi.fhir.cdshooks.enabled=false",
    "hapi.fhir.server_address=",
    "hapi.fhir.custom-bean-packages=com.lantanagroup.pdex"
})
class DavinciDataExportIT {

  private static final String PROVIDER_MATCH_PROFILE = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-provider-member-match";
  private static final String PURPOSE_CS = "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/pdex-consent-api-purpose";
  private static final String SNAPSHOT = "hl7.fhir.us.davinci-pdex#provider-snapshot";
  private static final String DISCRIMINATOR = "http://hl7.org/fhir/us/carin-bb/CodeSystem/C4BBAdjudicationDiscriminator";
  private static final String CARIN_PROFESSIONAL = "http://hl7.org/fhir/us/carin-bb/StructureDefinition/C4BB-ExplanationOfBenefit-Professional-NonClinician|2.2.0";
  private static final String CODES = "http://example.org/dde-codes";

  @LocalServerPort
  private int port;

  @Autowired
  private IJobMaintenanceService jobMaintenanceService;

  private FhirContext ctx;
  private IGenericClient client;
  private String serverBase;
  private final ObjectMapper objectMapper = new ObjectMapper();

  @BeforeEach
  void setUp() {
    ctx = FhirContext.forR4();
    ctx.getRestfulClientFactory().setServerValidationMode(ServerValidationModeEnum.NEVER);
    ctx.getRestfulClientFactory().setSocketTimeout(1200 * 1000);
    serverBase = "http://localhost:" + port + "/fhir";
    client = ctx.newRestfulGenericClient(serverBase);
  }

  @Test
  void allRecordsOfMember1WithTheClaimAndOneTransmitter() throws Exception {
    String groupId = matchMember1();
    JsonNode manifest = objectMapper.readTree(runExport(groupId, snapshot()));
    Map<String, List<Resource>> files = outputs(manifest);
    assertEquals(0, manifest.get("error").size(), manifest.toString());

    assertEquals(Set.of("member-1"), ids(files, "Patient"));
    assertEquals(Set.of("condition-1", "condition-2"), ids(files, "Condition"));
    assertEquals(Set.of("coverage-1", "coverage-concurrent", "coverage-prior"), ids(files, "Coverage"));
    assertEquals(Set.of("encounter-1", "encounter-2"), ids(files, "Encounter"));
    assertEquals(Set.of("medrequest-1"), ids(files, "MedicationRequest"));
    assertEquals(Set.of("meddispense-1"), ids(files, "MedicationDispense"));
    assertEquals(Set.of("priorauth-approved", "priorauth-denied", "priorauth-pending", "claim-1"),
        ids(files, "ExplanationOfBenefit"));
    assertEquals(Set.of(groupId), ids(files, "Group"));
    assertTrue(ids(files, "Organization").contains("payer-a"), ids(files, "Organization").toString());
    assertFalse(files.containsKey("Consent"));

    List<Provenance> provenances = files.get("Provenance").stream().map(Provenance.class::cast).toList();
    List<Provenance> transmitters = provenances.stream().filter(DavinciDataExportIT::isTransmitter).toList();
    assertEquals(1, transmitters.size());
    assertEquals(Set.of("provenance-1", "provenance-2", "provenance-3", "provenance-4", "provenance-5"),
        provenances.stream().filter(p -> !isTransmitter(p)).map(p -> p.getIdElement().getIdPart()).collect(Collectors.toSet()));
    Provenance transmitter = transmitters.get(0);
    assertTrue(transmitter.getMeta().hasProfile("http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-provenance"));
    assertEquals("Organization/payer-a", transmitter.getAgentFirstRep().getWho().getReference());
    assertTrue(transmitter.getAgentFirstRep().getType().hasCoding(
        "http://hl7.org/fhir/us/core/CodeSystem/us-core-provenance-participant-type", "transmitter"));
    Set<String> expectedTargets = files.values().stream().flatMap(List::stream).filter(r -> r != transmitter)
        .map(r -> r.fhirType() + "/" + r.getIdElement().getIdPart()).collect(Collectors.toSet());
    assertEquals(expectedTargets,
        transmitter.getTarget().stream().map(Reference::getReference).collect(Collectors.toSet()));
    // The cutoff of the searches is the transaction time of the manifest.
    assertEquals(new InstantType(manifest.get("transactionTime").asText()).getValue(), transmitter.getRecorded());

    ExplanationOfBenefit claim = (ExplanationOfBenefit) resource(files, "ExplanationOfBenefit", "claim-1");
    assertTrue(ctx.newTerser().getAllPopulatedChildElementsOfType(claim, Money.class).isEmpty());
    assertTrue(claim.getItemFirstRep().getAdjudication().stream()
        .anyMatch(a -> a.getCategory().hasCoding(DISCRIMINATOR, "benefitpaymentstatus")));
    assertEquals("2026-09-25", claim.getPayment().getDateElement().getValueAsString());
    assertTrue(claim.getMeta().getProfile().get(0).getValue().endsWith("-Basis|2.2.0"));
    ExplanationOfBenefit storedClaim = client.read().resource(ExplanationOfBenefit.class).withId("claim-1").execute();
    assertEquals(2, storedClaim.getTotal().size());
    assertEquals("1", storedClaim.getMeta().getVersionId());
    ExplanationOfBenefit priorAuth = (ExplanationOfBenefit) resource(files, "ExplanationOfBenefit", "priorauth-approved");
    ExplanationOfBenefit storedPriorAuth = client.read().resource(ExplanationOfBenefit.class).withId("priorauth-approved").execute();
    priorAuth.getMeta().setSource(null);
    storedPriorAuth.getMeta().setSource(null);
    assertEquals(ctx.newJsonParser().encodeResourceToString(storedPriorAuth), ctx.newJsonParser().encodeResourceToString(priorAuth));
  }

  @Test
  void onlyMemberOptedOutAfterTheMatchGivesNoOutputAndOneError() throws Exception {
    String groupId = matchMember1();
    client.update().resource(consent("dde-optout-member-1", "Patient/member-1", ConsentProvisionType.DENY)).execute();
    try {
      for (Parameters request : List.of(snapshot(), snapshot().addParameter("_type", new StringType("Coverage,Condition")))) {
        JsonNode manifest = objectMapper.readTree(runExport(groupId, request));
        assertEquals(0, manifest.get("output").size(), manifest.toString());
        assertEquals(1, manifest.get("error").size(), manifest.toString());
        List<OperationOutcome> errors = resourcesOf(manifest.get("error").get(0).get("url").asText(), OperationOutcome.class);
        assertEquals(1, errors.size());
        OperationOutcome.OperationOutcomeIssueComponent issue = errors.get(0).getIssueFirstRep();
        assertEquals("warning", issue.getSeverity().toCode());
        assertEquals("suppressed", issue.getCode().toCode());
        assertEquals("No data of Patient/member-1 is in this export because of consent, privacy or access rules.",
            issue.getDiagnostics());
      }
    } finally {
      client.delete().resourceById("Consent", "dde-optout-member-1").execute();
    }
  }

  @Test
  void optOutOfOneOfTwoMembersLeavesOnlyTheOther() throws Exception {
    patient("dde3-a");
    patient("dde3-b");
    condition("dde3-cond-a", "dde3-a");
    condition("dde3-cond-b", "dde3-b");
    String groupId = matchGroup("dde3-group", "dde3-a", "dde3-b");
    client.update().resource(consent("dde3-optout-b", "Patient/dde3-b", ConsentProvisionType.DENY)).execute();

    JsonNode manifest = objectMapper.readTree(runExport(groupId, snapshot()));
    Map<String, List<Resource>> files = outputs(manifest);
    assertEquals(Set.of("dde3-a"), ids(files, "Patient"));
    assertEquals(Set.of("dde3-cond-a"), ids(files, "Condition"));
    Group group = (Group) files.get("Group").get(0);
    assertEquals(List.of("Patient/dde3-a"), group.getMember().stream().map(m -> m.getEntity().getReference()).toList());
    assertEquals(List.of("No data of Patient/dde3-b is in this export because of consent, privacy or access rules."),
        diagnostics(manifest));
  }

  @Test
  void patientParameterKeepsMembersAndIgnoresOthers() throws Exception {
    patient("dde4-a");
    patient("dde4-b");
    condition("dde4-cond-a", "dde4-a");
    condition("dde4-cond-b", "dde4-b");
    String groupId = matchGroup("dde4-group", "dde4-a", "dde4-b");

    JsonNode member = objectMapper.readTree(runExport(groupId,
        snapshot().addParameter("patient", new Reference(serverBase + "/Patient/dde4-a"))));
    assertEquals(Set.of("dde4-cond-a"), ids(outputs(member), "Condition"));
    assertEquals(0, member.get("error").size());

    JsonNode withNonMember = objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("patient", new Reference("Patient/dde4-a"))
        .addParameter("patient", new Reference("Patient/member-2"))));
    assertEquals(Set.of("dde4-a"), ids(outputs(withNonMember), "Patient"));
    assertEquals(List.of("Patient/member-2 was ignored: it is not a member of Group/" + groupId + "."),
        diagnostics(withNonMember));

    JsonNode onlyNonMembers = objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("patient", new Reference("Patient/member-2"))
        .addParameter("patient", new Reference("Patient/does-not-exist"))
        .addParameter("patient", new Reference("http://other.example.org/fhir/Patient/dde4-a"))));
    assertEquals(0, onlyNonMembers.get("output").size());
    assertEquals(3, diagnostics(onlyNonMembers).size());

    assertKickoff400(groupId, snapshot().addParameter("patient", new StringType("Patient/dde4-a")), "patient");
    assertKickoff400(groupId, snapshot().addParameter("patient", new Reference().setDisplay("A")), "patient");
  }

  @Test
  void claimWithContainedIsLeftOutAndNamed() throws Exception {
    patient("dde5-a");
    ExplanationOfBenefit claim = new ExplanationOfBenefit();
    claim.setId("dde5-claim");
    claim.getMeta().addProfile(CARIN_PROFESSIONAL);
    claim.setStatus(ExplanationOfBenefit.ExplanationOfBenefitStatus.ACTIVE);
    claim.setType(new CodeableConcept(new Coding("http://terminology.hl7.org/CodeSystem/claim-type", "professional", null)));
    claim.setUse(ExplanationOfBenefit.Use.CLAIM);
    claim.setPatient(new Reference("Patient/dde5-a"));
    claim.setCreatedElement(new DateTimeType("2026-09-18T08:00:00-05:00"));
    claim.setInsurer(new Reference("Organization/payer-a"));
    claim.setProvider(new Reference("#prov"));
    claim.setOutcome(ExplanationOfBenefit.RemittanceOutcome.COMPLETE);
    claim.addInsurance().setFocal(true).setCoverage(new Reference("Coverage/coverage-1"));
    Organization provider = new Organization();
    provider.setId("prov");
    provider.setName("Contained provider");
    claim.addContained(provider);
    client.update().resource(claim).execute();
    String groupId = matchGroup("dde5-group", "dde5-a");

    JsonNode manifest = objectMapper.readTree(runExport(groupId, snapshot()));
    assertFalse(outputs(manifest).containsKey("ExplanationOfBenefit"));
    assertEquals(List.of("ExplanationOfBenefit/dde5-claim is not in this export: it cannot be given in a non-financial form."),
        diagnostics(manifest));
    assertEquals("not-supported", errors(manifest).get(0).getIssueFirstRep().getCode().toCode());
  }

  @Test
  void typeFiltersAndTimeLimits() throws Exception {
    patient("dde6-a");
    String groupId = matchGroup("dde6-group", "dde6-a");
    Observation observationA = observation("dde6-obs-a", "dde6-a", "A");
    observation("dde6-obs-b", "dde6-a", "B");
    observation("dde6-obs-c", "dde6-a", "C");
    medicationRequest("dde6-mr-active", "dde6-a", MedicationRequest.MedicationRequestStatus.ACTIVE);
    medicationRequest("dde6-mr-stopped", "dde6-a", MedicationRequest.MedicationRequestStatus.STOPPED);
    String later = new InstantType(new Date(System.currentTimeMillis() + 60_000)).getValueAsString();

    Map<String, List<Resource>> untilAndFilter = outputs(objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("_until", new InstantType(later))
        .addParameter("_typeFilter", new StringType("Observation?code=" + CODES + "|A")))));
    assertEquals(Set.of("dde6-obs-a"), ids(untilAndFilter, "Observation"));
    assertEquals(Set.of("dde6-mr-active", "dde6-mr-stopped"), ids(untilAndFilter, "MedicationRequest"));

    Map<String, List<Resource>> twoQueries = outputs(objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("_typeFilter", new StringType("Observation?code=" + CODES + "|A,Observation?code=" + CODES + "|B")))));
    assertEquals(Set.of("dde6-obs-a", "dde6-obs-b"), ids(twoQueries, "Observation"));

    Map<String, List<Resource>> orValue = outputs(objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("_typeFilter", new StringType("Observation?code=" + CODES + "|A," + CODES + "|B")))));
    assertEquals(Set.of("dde6-obs-a", "dde6-obs-b"), ids(orValue, "Observation"));

    Map<String, List<Resource>> medicationAfter = outputs(objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("_typeFilter", new StringType("Observation?code=" + CODES + "|A,MedicationRequest?status=active")))));
    assertEquals(Set.of("dde6-obs-a"), ids(medicationAfter, "Observation"));
    assertEquals(Set.of("dde6-mr-active"), ids(medicationAfter, "MedicationRequest"));

    Map<String, List<Resource>> repeated = outputs(objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("_typeFilter", new StringType("Observation?code=" + CODES + "|B"))
        .addParameter("_typeFilter", new StringType("MedicationRequest?status=stopped")))));
    assertEquals(Set.of("dde6-obs-b"), ids(repeated, "Observation"));
    assertEquals(Set.of("dde6-mr-stopped"), ids(repeated, "MedicationRequest"));

    Map<String, List<Resource>> patientQuery = outputs(objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("_typeFilter", new StringType("Patient?gender=female")))));
    assertFalse(patientQuery.containsKey("Patient"));
    assertEquals(Set.of("dde6-obs-a", "dde6-obs-b", "dde6-obs-c"), ids(patientQuery, "Observation"));
    assertEquals(Set.of("dde6-mr-active", "dde6-mr-stopped"), ids(patientQuery, "MedicationRequest"));

    Date changed = observationA.getMeta().getLastUpdated();
    Parameters atSince = snapshot().addParameter("_type", new StringType("Observation"))
        .addParameter("_since", new InstantType(changed));
    assertFalse(ids(outputs(objectMapper.readTree(runExport(groupId, atSince))), "Observation").contains("dde6-obs-a"));
    Parameters justBefore = snapshot().addParameter("_type", new StringType("Observation"))
        .addParameter("_since", new InstantType(new Date(changed.getTime() - 1)));
    assertTrue(ids(outputs(objectMapper.readTree(runExport(groupId, justBefore))), "Observation").contains("dde6-obs-a"));
    Parameters atUntil = snapshot().addParameter("_type", new StringType("Observation"))
        .addParameter("_until", new InstantType(changed));
    assertFalse(ids(outputs(objectMapper.readTree(runExport(groupId, atUntil))), "Observation").contains("dde6-obs-a"));
    Parameters justAfter = snapshot().addParameter("_type", new StringType("Observation"))
        .addParameter("_until", new InstantType(new Date(changed.getTime() + 1)));
    assertTrue(ids(outputs(objectMapper.readTree(runExport(groupId, justAfter))), "Observation").contains("dde6-obs-a"));
  }

  @Test
  void eachKickOffErrorAnswers400() throws Exception {
    String groupId = matchGroup("dde7-group", "member-1");
    assertKickoff400(groupId, new Parameters(), "exportType");
    assertKickoff400(groupId, new Parameters().addParameter("exportType", new CanonicalType("hl7.fhir.us.davinci-pdex#payertopayer")), "exportType");
    assertKickoff400(groupId, new Parameters().addParameter("exportType", new CanonicalType("other")), "exportType");
    assertKickoff400(groupId, snapshot().addParameter("exportType", new CanonicalType(SNAPSHOT)), "exportType");
    // A valueUri is accepted too.
    kickoff(groupId, new Parameters().addParameter("exportType", new UriType(SNAPSHOT)));

    Group plain = new Group();
    plain.setId("dde7-plain");
    plain.setType(Group.GroupType.PERSON).setActual(true);
    plain.setManagingEntity(new Reference("Organization/payer-a"));
    client.update().resource(plain).execute();
    assertKickoff400("dde7-plain", snapshot(), "pdex-provider-member-match");
    assertKickoff400(optOutGroup(), snapshot(), "pdex-provider-member-match");
    assertKickoff404("dde7-unknown", snapshot());

    Group notAPayer = client.read().resource(Group.class).withId(groupId).execute();
    notAPayer.setId("dde7-not-a-payer");
    notAPayer.setManagingEntity(new Reference("Organization/provider-a"));
    client.update().resource(notAPayer).execute();
    assertKickoff400("dde7-not-a-payer", snapshot(), "managingEntity");
    notAPayer.setManagingEntity(null);
    client.update().resource(notAPayer).execute();
    assertKickoff400("dde7-not-a-payer", snapshot(), "managingEntity");

    assertKickoff400(groupId, snapshot().addParameter("patient", new StringType("Patient/member-1")), "patient");
    assertKickoff400(groupId, snapshot().addParameter("patient", new Reference()), "patient");
    assertKickoff400(groupId, new Parameters().addParameter("exportType", new CanonicalType("hl7.fhir.us.davinci-pdex#provider-delta")), "_since");
    assertKickoff400(groupId, snapshot().addParameter("_since", new StringType("2026-01-01")), "_since");
    assertKickoff400(groupId, snapshot().addParameter("_until", new StringType("2026-01-01T10:00:00")), "_until");
    assertKickoff400(groupId, snapshot().addParameter("_type", new StringType("Consent")), "_type");
    assertKickoff400(groupId, snapshot().addParameter("_type", new StringType("Organization,Practitioner")), "_type");
    assertKickoff400(groupId, snapshot().addParameter("_typeFilter", new StringType("Observation")), "_typeFilter");
    assertKickoff400(groupId, snapshot().addParameter("_type", new StringType("Condition"))
        .addParameter("_typeFilter", new StringType("Observation?code=1")), "_typeFilter");
    assertKickoff400(groupId, snapshot().addParameter("_typeFilter", new StringType("Group?name=x")), "_typeFilter");
    assertKickoff400(groupId, snapshot().addParameter("_typeFilter", new StringType("Observation?_lastUpdated=gt2026-01-01")), "_lastUpdated");
    assertKickoff400(groupId, snapshot().addParameter("_typeFilter", new StringType("Observation?_include=Observation:subject")), "_include");
    assertKickoff400(groupId, snapshot().addParameter("_typeFilter", new StringType("Observation?code=")), "_typeFilter");
    assertKickoff400(groupId, snapshot().addParameter("_typeFilter", new StringType("Observation?unknown-parameter=1")), "_typeFilter");
    assertKickoff400(groupId, snapshot().addParameter("_outputFormat", new StringType("text/csv")), "_outputFormat");
    assertKickoff400(groupId, snapshot().addParameter("includeAssociatedData", new StringType("LatestProvenanceResources")),
        "includeAssociatedData");
    HttpPost noValue = exportPost(groupId, snapshot());
    noValue.setEntity(new StringEntity("{\"resourceType\":\"Parameters\",\"parameter\":[{\"name\":\"exportType\","
        + "\"valueUri\":\"" + SNAPSHOT + "\"},{\"name\":\"_type\"}]}", ContentType.create("application/fhir+json", StandardCharsets.UTF_8)));
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(noValue)) {
      String body = EntityUtils.toString(response.getEntity(), StandardCharsets.UTF_8);
      assertEquals(400, response.getStatusLine().getStatusCode(), body);
      assertTrue(body.contains("_type"), body);
    }
    for (String format : List.of("application/fhir+ndjson", "application/ndjson", "ndjson")) {
      kickoff(groupId, snapshot().addParameter("_outputFormat", new StringType(format)));
    }

    HttpPost withFormat = exportPost(groupId, snapshot());
    withFormat.setURI(java.net.URI.create(withFormat.getURI() + "?_format=json&_pretty=true"));
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(withFormat)) {
      EntityUtils.consume(response.getEntity());
      assertEquals(202, response.getStatusLine().getStatusCode());
    }
    HttpPost inUrl = exportPost(groupId, snapshot());
    inUrl.setURI(java.net.URI.create(inUrl.getURI() + "?_type=Patient"));
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(inUrl)) {
      assertEquals(400, response.getStatusLine().getStatusCode());
      assertTrue(EntityUtils.toString(response.getEntity(), StandardCharsets.UTF_8).contains("_type"));
    }
  }

  @Test
  void genericGroupExportIsRefusedOnProviderAccessGroups() throws Exception {
    String matchGroupId = matchGroup("dde8-match", "member-1");
    assertEquals(400, groupExportStatus(matchGroupId));
    assertEquals(400, groupExportStatus(optOutGroup()));
    for (String profile : List.of("pdex-provider-member-match", "pdex-provider-member-no-match", "pdex-member-opt-out",
        "pdex-provider-group", "pdex-treatment-relationship")) {
      for (String version : List.of("", "|2.2.0")) {
        Group group = new Group();
        group.setId("dde8-" + profile + (version.isEmpty() ? "" : "-v"));
        group.getMeta().addProfile("http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/" + profile + version);
        group.setType(Group.GroupType.PERSON).setActual(true);
        group.addMember().setEntity(new Reference("Patient/member-1"));
        client.update().resource(group).execute();
        assertEquals(400, groupExportStatus(group.getIdElement().getIdPart()), profile + version);
      }
    }

    Group plain = new Group();
    plain.setId("dde8-plain");
    plain.setType(Group.GroupType.PERSON).setActual(true);
    plain.addMember().setEntity(new Reference("Patient/member-1"));
    client.update().resource(plain).execute();
    assertEquals(202, groupExportStatus("dde8-plain"));
    plain.setId("dde8-payer");
    plain.setManagingEntity(new Reference("Organization/payer-a"));
    client.update().resource(plain).execute();
    assertEquals(202, groupExportStatus("dde8-payer"));
  }

  @Test
  void referenceToARecordOfAnotherPersonDoesNotExportIt() throws Exception {
    patient("dde9-a");
    patient("dde9-b");
    condition("dde9-cond-b", "dde9-b");
    Encounter encounter = encounter("dde9-enc-a", "dde9-a");
    encounter.addDiagnosis().setCondition(new Reference("Condition/dde9-cond-b"));
    client.update().resource(encounter).execute();
    String groupId = matchGroup("dde9-group", "dde9-a");

    Map<String, List<Resource>> files = outputs(objectMapper.readTree(runExport(groupId, snapshot())));
    for (List<Resource> resources : files.values()) {
      for (Resource resource : resources) {
        assertFalse(resource.getIdElement().getIdPart().startsWith("dde9-cond-b"), resource.getId());
        assertFalse(resource.getIdElement().getIdPart().equals("dde9-b"), resource.getId());
      }
    }
    Encounter exported = (Encounter) resource(files, "Encounter", "dde9-enc-a");
    assertEquals("Condition/dde9-cond-b", exported.getDiagnosisFirstRep().getCondition().getReference());
  }

  @Test
  void recordsInTheCompartmentOfASecondPerson() throws Exception {
    patient("dde10-a");
    patient("dde10-b");
    encounter("dde10-enc-a", "dde10-a");
    condition("dde10-cond-b", "dde10-b");
    provenance("dde10-prov-a", "Encounter/dde10-enc-a", "Organization/payer-a");
    provenance("dde10-prov-ab", "Encounter/dde10-enc-a", "Condition/dde10-cond-b");
    Provenance practitionerAgent = provenanceOf("dde10-prov-practitioner", "Encounter/dde10-enc-a");
    practitionerAgent.addAgent().setWho(new Reference("Practitioner/practitioner-1"));
    practitionerAgent.addEntity().setRole(Provenance.ProvenanceEntityRole.SOURCE)
        .setWhat(new Reference().setIdentifier(new org.hl7.fhir.r4.model.Identifier().setSystem("urn:x").setValue("1")));
    client.update().resource(practitionerAgent).execute();
    Provenance containedPatient = provenanceOf("dde10-prov-contained", "Encounter/dde10-enc-a");
    Patient copyOfB = new Patient();
    copyOfB.setId("b");
    copyOfB.addName().setFamily("OptedOutPersonName");
    containedPatient.addContained(copyOfB);
    containedPatient.addAgent().setWho(new Reference("#b"));
    client.update().resource(containedPatient).execute();
    Provenance entity = provenanceOf("dde10-prov-entity", "Encounter/dde10-enc-a");
    entity.addEntity().setRole(Provenance.ProvenanceEntityRole.SOURCE).setWhat(new Reference("Patient/dde10-b"));
    client.update().resource(entity).execute();
    Provenance agent = provenanceOf("dde10-prov-agent", "Encounter/dde10-enc-a");
    agent.addAgent().setWho(new Reference("Patient/dde10-b"));
    client.update().resource(agent).execute();
    Provenance onBehalfOf = provenanceOf("dde10-prov-onbehalf", "Encounter/dde10-enc-a");
    onBehalfOf.getAgentFirstRep().setOnBehalfOf(new Reference("Patient/dde10-b"));
    client.update().resource(onBehalfOf).execute();
    Provenance extension = provenanceOf("dde10-prov-extension", "Encounter/dde10-enc-a");
    extension.addExtension("http://example.org/about", new Reference("Patient/dde10-b"));
    client.update().resource(extension).execute();
    provenance("dde10-prov-url", "Encounter/dde10-enc-a", "http://other.example.org/fhir/Condition/c1");
    coverage("dde10-cov-a", "dde10-a", "dde10-b");
    coverage("dde10-cov-control", "dde10-a", null);
    String groupId = matchGroup("dde10-group", "dde10-a", "dde10-b");

    Map<String, List<Resource>> both = outputs(objectMapper.readTree(runExport(groupId, snapshot())));
    assertEquals(Set.of("dde10-prov-a", "dde10-prov-practitioner"),
        ids(both, "Provenance").stream().filter(id -> id.startsWith("dde10-")).collect(Collectors.toSet()));
    assertEquals(Set.of("dde10-cov-a", "dde10-cov-control"), ids(both, "Coverage"));

    JsonNode onlyAManifest = objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("patient", new Reference("Patient/dde10-a"))));
    Map<String, List<Resource>> onlyA = outputs(onlyAManifest);
    assertEquals(Set.of("dde10-cov-control"), ids(onlyA, "Coverage"));
    assertTrue(ids(onlyA, "Encounter").contains("dde10-enc-a"));
    List<String> onlyADiagnostics = diagnostics(onlyAManifest);
    assertEquals(List.of("Coverage/dde10-cov-a is not in this export because of consent, privacy or access rules."),
        onlyADiagnostics);
    assertEquals("suppressed", errors(onlyAManifest).get(0).getIssueFirstRep().getCode().toCode());

    client.update().resource(consent("dde10-optout-b", "Patient/dde10-b", ConsentProvisionType.DENY)).execute();
    Map<String, List<Resource>> bOptedOut = outputs(objectMapper.readTree(runExport(groupId, snapshot())));
    assertEquals(Set.of("dde10-cov-control"), ids(bOptedOut, "Coverage"));
    assertTrue(ids(bOptedOut, "Encounter").contains("dde10-enc-a"));
  }

  @Test
  void optedOutSecondPersonOutsideTheGroupRemovesTheRecord() throws Exception {
    patient("dde13-a");
    Coverage coverage = new Coverage();
    coverage.setId("dde13-cov-a");
    coverage.setStatus(Coverage.CoverageStatus.ACTIVE);
    coverage.setBeneficiary(new Reference("Patient/dde13-a"));
    coverage.setSubscriber(new Reference("Patient/member-2"));
    coverage.addPayor(new Reference("Organization/payer-a"));
    client.update().resource(coverage).execute();
    Coverage outsider = coverage.copy();
    outsider.setId("dde13-cov-b");
    outsider.setSubscriber(new Reference("Patient/member-3"));
    client.update().resource(outsider).execute();
    String groupId = matchGroup("dde13-group", "dde13-a");

    Map<String, List<Resource>> files = outputs(objectMapper.readTree(runExport(groupId, snapshot())));
    assertEquals(Set.of("dde13-cov-b"), ids(files, "Coverage"));
  }

  @Test
  void provenanceTypesFiltersOnOtherPersonsAndOldSupportingRecords() throws Exception {
    String member1Group = matchGroup("dde14-member-1", "member-1");
    Map<String, List<Resource>> onlyProvenance = outputs(objectMapper.readTree(runExport(member1Group,
        snapshot().addParameter("_type", new StringType("Provenance")))));
    assertEquals(Set.of("Provenance"), onlyProvenance.keySet());
    assertEquals(6, onlyProvenance.get("Provenance").size());
    assertTrue(ids(onlyProvenance, "Provenance").containsAll(
        Set.of("provenance-1", "provenance-2", "provenance-3", "provenance-4", "provenance-5")));

    Map<String, List<Resource>> noProvenanceType = outputs(objectMapper.readTree(runExport(member1Group,
        snapshot().addParameter("_type", new StringType("Condition")))));
    assertEquals(Set.of("Condition", "Provenance"), noProvenanceType.keySet());
    assertEquals(1, noProvenanceType.get("Provenance").size());
    assertTrue(isTransmitter((Provenance) noProvenanceType.get("Provenance").get(0)));

    patient("dde14-a");
    patient("dde14-b");
    condition("dde14-cond-a", "dde14-a");
    condition("dde14-cond-b", "dde14-b");
    Practitioner practitioner = new Practitioner();
    practitioner.setId("dde14-practitioner");
    practitioner.addName().setFamily("Old");
    client.update().resource(practitioner).execute();
    Thread.sleep(5);
    InstantType since = new InstantType(new Date());
    Thread.sleep(5);
    Encounter encounter = encounter("dde14-enc-a", "dde14-a");
    encounter.addParticipant().setIndividual(new Reference("Practitioner/dde14-practitioner"));
    client.update().resource(encounter).execute();
    String groupId = matchGroup("dde14-group", "dde14-a");

    Map<String, List<Resource>> otherPerson = outputs(objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("_typeFilter", new StringType("Condition?patient=Patient/dde14-b,Patient?_id=dde14-b")))));
    assertFalse(otherPerson.containsKey("Condition"));
    assertFalse(otherPerson.containsKey("Patient"));

    Map<String, List<Resource>> sinceFiles = outputs(objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("_since", since))));
    assertEquals(Set.of("dde14-enc-a"), ids(sinceFiles, "Encounter"));
    assertEquals(Set.of("dde14-practitioner"), ids(sinceFiles, "Practitioner"));
    assertFalse(sinceFiles.containsKey("Condition"));
  }

  @Test
  void groupFileKeepsTheContainedPatientsOfPermittedMembersOnly() throws Exception {
    Consent optIn = consent("dde15-optin-member-2", "Patient/member-2", ConsentProvisionType.PERMIT);
    optIn.getProvision().getPeriod().setStartElement(new DateTimeType("2026-11-03T00:00:00Z"));
    client.update().resource(optIn).execute();
    Group matched;
    try {
      matched = matchedGroupOfFirstBundles(2);
    } finally {
      // Without the opt-in, the stored deny of member-2 is in force again.
      client.delete().resourceById("Consent", "dde15-optin-member-2").execute();
    }
    assertEquals(Set.of("Patient/member-1", "Patient/member-2"),
        matched.getMember().stream().map(m -> m.getEntity().getReference()).collect(Collectors.toSet()));
    assertEquals(2, matched.getContained().size());

    JsonNode manifest = objectMapper.readTree(runExport(matched.getIdElement().getIdPart(), snapshot()));
    Group exported = (Group) outputs(manifest).get("Group").get(0);
    assertEquals(1, exported.getMember().size());
    Group.GroupMemberComponent member = exported.getMemberFirstRep();
    assertEquals("Patient/member-1", member.getEntity().getReference());
    String containedReference = ((Reference) member.getEntity().getExtensionFirstRep().getValue()).getReference();
    assertEquals(1, exported.getContained().size());
    assertEquals(containedReference, "#" + exported.getContained().get(0).getIdElement().getIdPart().replaceFirst("^#", ""));
    assertEquals(List.of("No data of Patient/member-2 is in this export because of consent, privacy or access rules."),
        diagnostics(manifest));
  }

  @Test
  void typeFilterWithIncludeRevincludeOrHasStartsNoJob() throws Exception {
    String groupId = matchGroup("dde16-group", "member-1");
    for (String query : List.of(
        "Observation?_include=Observation:subject", "Observation?%5Finclude=Observation:subject",
        "Observation?_INCLUDE=Observation:subject",
        "Patient?_revinclude=Provenance:target", "Patient?%5Frevinclude=Provenance:target",
        "Patient?_RevInclude=Provenance:target",
        "Patient?_has:Observation:subject:code=1", "Patient?%5Fhas:Observation:subject:code=1",
        "Patient?_HAS:Observation:subject:code=1")) {
      try (CloseableHttpClient http = HttpClients.createDefault();
          CloseableHttpResponse response = http.execute(exportPost(groupId,
              snapshot().addParameter("_typeFilter", new StringType(query))))) {
        String body = EntityUtils.toString(response.getEntity(), StandardCharsets.UTF_8);
        assertEquals(400, response.getStatusLine().getStatusCode(), query + ": " + body);
        assertTrue(body.contains("_typeFilter"), body);
        assertTrue(response.getFirstHeader("Content-Location") == null, query);
      }
    }
  }

  @Test
  void patientSubsetKeepsRecordsThatNameOrganizationsAndPractitioners() throws Exception {
    String member1Group = matchGroup("dde17-member-1", "member-1");
    JsonNode member1 = objectMapper.readTree(runExport(member1Group, snapshot()
        .addParameter("patient", new Reference("Patient/member-1"))));
    assertEquals(Set.of("coverage-1", "coverage-concurrent", "coverage-prior"), ids(outputs(member1), "Coverage"));
    assertEquals(0, member1.get("error").size(), member1.toString());

    patient("dde17-a");
    Observation observation = new Observation();
    observation.setId("dde17-obs");
    observation.setStatus(Observation.ObservationStatus.FINAL);
    observation.setCode(new CodeableConcept(new Coding(CODES, "P", null)));
    observation.setSubject(new Reference("Patient/dde17-a"));
    observation.addPerformer(new Reference("Organization/provider-a"));
    observation.addPerformer(new Reference("Practitioner/practitioner-1"));
    client.update().resource(observation).execute();
    coverage("dde17-cov", "dde17-a", null);
    provenance("dde17-prov", "Coverage/dde17-cov");
    String groupId = matchGroup("dde17-group", "dde17-a");

    Map<String, List<Resource>> subset = outputs(objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("patient", new Reference("Patient/dde17-a")))));
    assertEquals(Set.of("dde17-obs"), ids(subset, "Observation"));
    assertEquals(Set.of("dde17-cov"), ids(subset, "Coverage"));
    assertTrue(ids(subset, "Provenance").contains("dde17-prov"));
    Map<String, List<Resource>> all = outputs(objectMapper.readTree(runExport(groupId, snapshot())));
    assertTrue(ids(all, "Provenance").contains("dde17-prov"));
  }

  @Test
  void ownPatientRecordStaysWithALinkToAnotherPatient() throws Exception {
    patient("dde18-b");
    Patient patient = new Patient();
    patient.setId("dde18-a");
    patient.addName().setFamily("dde18-a");
    patient.addLink().setOther(new Reference("Patient/dde18-b")).setType(Patient.LinkType.SEEALSO);
    client.update().resource(patient).execute();
    String groupId = matchGroup("dde18-group", "dde18-a");

    JsonNode manifest = objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("patient", new Reference("Patient/dde18-a"))));
    assertEquals(Set.of("dde18-a"), ids(outputs(manifest), "Patient"));
    assertEquals(0, manifest.get("error").size(), manifest.toString());
  }

  @Test
  void groupCopyHasNoTextNoExtensionsAndTheKeptQuantity() throws Exception {
    patient("dde19-a");
    patient("dde19-b");
    matchGroup("dde19-group", "dde19-a", "dde19-b");
    Group group = client.read().resource(Group.class).withId("dde19-group").execute();
    group.getText().setStatus(org.hl7.fhir.r4.model.Narrative.NarrativeStatus.GENERATED)
        .setDivAsString("<div xmlns=\"http://www.w3.org/1999/xhtml\">Members: dde19-a, dde19-b</div>");
    group.addExtension("http://example.org/note", new StringType("about Patient/dde19-b"));
    group.addModifierExtension(new org.hl7.fhir.r4.model.Extension("http://example.org/modifier", new StringType("about Patient/dde19-b")));
    group.setQuantity(2);
    client.update().resource(group).execute();
    client.update().resource(consent("dde19-optout-b", "Patient/dde19-b", ConsentProvisionType.DENY)).execute();

    Group exported = (Group) outputs(objectMapper.readTree(runExport("dde19-group", snapshot()))).get("Group").get(0);
    assertEquals(1, exported.getMember().size());
    assertFalse(exported.hasText());
    assertFalse(exported.hasExtension());
    assertFalse(exported.hasModifierExtension());
    assertEquals(1, exported.getQuantity());
  }

  @Test
  void failedConsentCheckOfASecondPersonNamesTheRecord() throws Exception {
    patient("dde20-a");
    patient("dde20-parent");
    coverage("dde20-cov", "dde20-a", "dde20-parent");
    Bundle consents = new Bundle().setType(Bundle.BundleType.TRANSACTION);
    for (int i = 0; i < 1000; i++) {
      Consent consent = consent("dde20-c-" + i, "Patient/dde20-parent", ConsentProvisionType.PERMIT);
      consents.addEntry().setResource(consent).getRequest().setMethod(Bundle.HTTPVerb.PUT).setUrl("Consent/dde20-c-" + i);
    }
    client.transaction().withBundle(consents).execute();
    String groupId = matchGroup("dde20-group", "dde20-a");

    String pollUrl = kickoff(groupId, snapshot().addParameter("_type", new StringType("Coverage")));
    await().atMost(3, TimeUnit.MINUTES).pollInterval(1, TimeUnit.SECONDS).until(() -> {
      try {
        jobMaintenanceService.runActiveJobMaintenancePass();
      } catch (Exception e) {
        // a maintenance pass may already be running; polling continues
      }
      return getStatus(pollUrl) != 202;
    });
    assertEquals(500, getStatus(pollUrl));
    String body = get(pollUrl);
    assertTrue(body.contains("Consent check for a second person of Coverage/dde20-cov"), body);
    assertFalse(body.contains("dde20-parent"), body);
  }

  @Test
  void deleteOfACompletedExportRemovesTheOutputAndErrorFiles() throws Exception {
    patient("dde21-a");
    patient("dde21-b");
    String groupId = matchGroup("dde21-group", "dde21-a", "dde21-b");
    client.update().resource(consent("dde21-optout-b", "Patient/dde21-b", ConsentProvisionType.DENY)).execute();
    String pollUrl = kickoff(groupId, snapshot());
    waitForStatus(pollUrl, 200);
    JsonNode manifest = objectMapper.readTree(get(pollUrl));
    List<String> files = new ArrayList<>();
    manifest.get("output").forEach(o -> files.add(o.get("url").asText()));
    manifest.get("error").forEach(o -> files.add(o.get("url").asText()));
    assertTrue(manifest.get("output").size() > 0 && manifest.get("error").size() == 1, manifest.toString());

    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(new HttpDelete(pollUrl))) {
      assertEquals(202, response.getStatusLine().getStatusCode());
    }
    assertEquals(404, getStatus(pollUrl));
    for (String file : files) {
      int status = getStatus(file);
      assertTrue(status == 404 || status == 410, file + " status " + status);
    }
  }

  @Test
  void supportingRecordsFollowUntilAndTheirTypeFilter() throws Exception {
    patient("dde22-a");
    Practitioner practitioner = new Practitioner();
    practitioner.setId("dde22-practitioner");
    practitioner.addName().setFamily("Kept");
    client.update().resource(practitioner).execute();
    Encounter encounter = encounter("dde22-enc", "dde22-a");
    encounter.addParticipant().setIndividual(new Reference("Practitioner/dde22-practitioner"));
    client.update().resource(encounter).execute();
    String groupId = matchGroup("dde22-group", "dde22-a");

    Map<String, List<Resource>> otherFamily = outputs(objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("_typeFilter", new StringType("Practitioner?family=Other")))));
    assertEquals(Set.of("dde22-enc"), ids(otherFamily, "Encounter"));
    assertFalse(otherFamily.containsKey("Practitioner"));
    Map<String, List<Resource>> sameFamily = outputs(objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("_typeFilter", new StringType("Practitioner?family=Kept")))));
    assertEquals(Set.of("dde22-practitioner"), ids(sameFamily, "Practitioner"));

    Thread.sleep(5);
    InstantType until = new InstantType(new Date());
    Thread.sleep(5);
    practitioner.addName().setFamily("Changed");
    client.update().resource(practitioner).execute();
    Map<String, List<Resource>> untilFiles = outputs(objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("_until", until))));
    assertEquals(Set.of("dde22-enc"), ids(untilFiles, "Encounter"));
    assertFalse(untilFiles.containsKey("Practitioner"));
  }

  @Test
  void recordWithAContainedPatientIsSuppressed() throws Exception {
    patient("dde24-a");
    Coverage coverage = new Coverage();
    coverage.setId("dde24-cov");
    coverage.setStatus(Coverage.CoverageStatus.ACTIVE);
    coverage.setBeneficiary(new Reference("Patient/dde24-a"));
    Patient parent = new Patient();
    parent.setId("parent");
    parent.addName().setFamily("SecondPersonName");
    coverage.addContained(parent);
    coverage.setSubscriber(new Reference("#parent"));
    coverage.addPayor(new Reference("Organization/payer-a"));
    client.update().resource(coverage).execute();
    String groupId = matchGroup("dde24-group", "dde24-a");

    for (Parameters request : List.of(snapshot(), snapshot().addParameter("patient", new Reference("Patient/dde24-a")))) {
      String manifestText = runExport(groupId, request);
      JsonNode manifest = objectMapper.readTree(manifestText);
      assertFalse(outputs(manifest).containsKey("Coverage"), manifestText);
      assertEquals(List.of("Coverage/dde24-cov is not in this export because of consent, privacy or access rules."),
          diagnostics(manifest));
    }
  }

  @Test
  void deviceOfAnotherPersonAndTypedIdentifierReferencesLeaveAProvenanceOut() throws Exception {
    patient("dde25-a");
    patient("dde25-b");
    encounter("dde25-enc-a", "dde25-a");
    Device device = new Device();
    device.setId("dde25-device-b");
    device.setPatient(new Reference("Patient/dde25-b"));
    client.update().resource(device).execute();
    Device ownDevice = new Device();
    ownDevice.setId("dde25-device-a");
    ownDevice.setPatient(new Reference("Patient/dde25-a"));
    client.update().resource(ownDevice).execute();
    provenance("dde25-prov-device", "Encounter/dde25-enc-a", "Device/dde25-device-b");
    Provenance typedPatient = provenanceOf("dde25-prov-typed-patient", "Encounter/dde25-enc-a");
    typedPatient.addAgent().setWho(new Reference().setType("Patient").setDisplay("Second Person")
        .setIdentifier(new org.hl7.fhir.r4.model.Identifier().setSystem("urn:x").setValue("b")));
    client.update().resource(typedPatient).execute();
    Provenance typedRelated = provenanceOf("dde25-prov-typed-related", "Encounter/dde25-enc-a");
    typedRelated.addAgent().setWho(new Reference().setType("RelatedPerson")
        .setIdentifier(new org.hl7.fhir.r4.model.Identifier().setSystem("urn:x").setValue("r")));
    client.update().resource(typedRelated).execute();
    Provenance typedOrganization = provenanceOf("dde25-prov-typed-organization", "Encounter/dde25-enc-a");
    typedOrganization.addAgent().setWho(new Reference().setType("Organization")
        .setIdentifier(new org.hl7.fhir.r4.model.Identifier().setSystem("urn:x").setValue("o")));
    typedOrganization.addAgent().setWho(new Reference().setType("Practitioner")
        .setIdentifier(new org.hl7.fhir.r4.model.Identifier().setSystem("urn:x").setValue("p")));
    client.update().resource(typedOrganization).execute();
    String groupId = matchGroup("dde25-group", "dde25-a");

    Map<String, List<Resource>> files = outputs(objectMapper.readTree(runExport(groupId, snapshot())));
    assertEquals(Set.of("dde25-device-a"), ids(files, "Device"));
    assertEquals(Set.of("dde25-prov-typed-organization"),
        ids(files, "Provenance").stream().filter(id -> id.startsWith("dde25-")).collect(Collectors.toSet()));
  }

  @Test
  void referencesWithTheBaseOfThisServerAreLocal() throws Exception {
    patient("dde23-a");
    condition("dde23-cond", "dde23-a");
    Practitioner practitioner = new Practitioner();
    practitioner.setId("dde23-practitioner");
    practitioner.addName().setFamily("Local");
    client.update().resource(practitioner).execute();
    Encounter encounter = encounter("dde23-enc", "dde23-a");
    encounter.addParticipant().setIndividual(new Reference(serverBase + "/Practitioner/dde23-practitioner"));
    client.update().resource(encounter).execute();
    Provenance provenance = provenanceOf("dde23-prov", "Encounter/dde23-enc");
    provenance.addEntity().setRole(Provenance.ProvenanceEntityRole.SOURCE)
        .setWhat(new Reference(serverBase + "/Encounter/dde23-enc"));
    client.update().resource(provenance).execute();
    Group group = new Group();
    group.setId("dde23-group");
    group.getMeta().addProfile(PROVIDER_MATCH_PROFILE);
    group.setType(Group.GroupType.PERSON).setActual(true);
    group.setManagingEntity(new Reference("Organization/payer-a"));
    group.addMember().setEntity(new Reference(serverBase + "/Patient/dde23-a"));
    group.addMember().setEntity(new Reference("http://other.example.org/fhir/Patient/dde23-a"));
    client.update().resource(group).execute();

    for (Parameters request : List.of(snapshot(), snapshot().addParameter("patient", new Reference("Patient/dde23-a")))) {
      Map<String, List<Resource>> files = outputs(objectMapper.readTree(runExport("dde23-group", request)));
      assertEquals(Set.of("dde23-a"), ids(files, "Patient"));
      assertEquals(Set.of("dde23-cond"), ids(files, "Condition"));
      assertEquals(Set.of("dde23-practitioner"), ids(files, "Practitioner"));
      assertTrue(ids(files, "Provenance").contains("dde23-prov"));
      Group exported = (Group) files.get("Group").get(0);
      assertEquals(List.of(serverBase + "/Patient/dde23-a"),
          exported.getMember().stream().map(m -> m.getEntity().getReference()).toList());
    }
  }

  @Test
  void transmitterIsInTheFileAlsoWhenAProvenanceFilterDoesNotMatchIt() throws Exception {
    String groupId = matchGroup("dde26-group", "member-1");
    Map<String, List<Resource>> files = outputs(objectMapper.readTree(runExport(groupId, snapshot()
        .addParameter("_type", new StringType("Patient,Provenance"))
        .addParameter("_typeFilter", new StringType("Provenance?_id=provenance-1")))));
    List<Provenance> provenances = files.get("Provenance").stream().map(Provenance.class::cast).toList();
    assertEquals(2, provenances.size());
    assertEquals(Set.of("provenance-1"), provenances.stream().filter(p -> !isTransmitter(p))
        .map(p -> p.getIdElement().getIdPart()).collect(Collectors.toSet()));
    assertEquals(1, provenances.stream().filter(DavinciDataExportIT::isTransmitter).count());
  }

  @Test
  void cancelGives404AndTheGroupDoesNotChange() throws Exception {
    String groupId = matchGroup("dde11-group", "member-1");
    String versionBefore = client.read().resource(Group.class).withId(groupId).execute().getMeta().getVersionId();
    runExport(groupId, snapshot());
    assertEquals(versionBefore, client.read().resource(Group.class).withId(groupId).execute().getMeta().getVersionId());

    String pollUrl = kickoff(groupId, snapshot());
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(new HttpDelete(pollUrl))) {
      assertEquals(202, response.getStatusLine().getStatusCode());
    }
    assertEquals(404, getStatus(pollUrl));
  }

  @Test
  void getIsNotAcceptedAndTheCapabilityStatementNamesTheAtrDefinition() throws Exception {
    String groupId = matchGroup("dde12-group", "member-1");
    int status = getStatus(serverBase + "/Group/" + groupId + "/$davinci-data-export?exportType=" + SNAPSHOT);
    assertEquals(405, status);
    String metadata = get(serverBase + "/metadata");
    assertTrue(metadata.contains("\"definition\": \"http://hl7.org/fhir/us/davinci-atr/OperationDefinition/davinci-data-export\"")
        || metadata.contains("\"definition\":\"http://hl7.org/fhir/us/davinci-atr/OperationDefinition/davinci-data-export\""),
        metadata);
  }

  @Test
  void searchThatReachesTheLimitFailsTheJob() throws Exception {
    patient("dde-limit");
    Bundle observations = new Bundle().setType(Bundle.BundleType.TRANSACTION);
    for (int i = 0; i < 1000; i++) {
      Observation observation = new Observation();
      observation.setStatus(Observation.ObservationStatus.FINAL);
      observation.setCode(new CodeableConcept(new Coding(CODES, "L", null)));
      observation.setSubject(new Reference("Patient/dde-limit"));
      observations.addEntry().setResource(observation).getRequest().setMethod(Bundle.HTTPVerb.POST).setUrl("Observation");
    }
    client.transaction().withBundle(observations).execute();
    String groupId = matchGroup("dde-limit-group", "dde-limit");

    String pollUrl = kickoff(groupId, snapshot().addParameter("_type", new StringType("Observation")));
    await().atMost(3, TimeUnit.MINUTES).pollInterval(1, TimeUnit.SECONDS).until(() -> {
      try {
        jobMaintenanceService.runActiveJobMaintenancePass();
      } catch (Exception e) {
        // a maintenance pass may already be running; polling continues
      }
      return getStatus(pollUrl) != 202;
    });
    assertEquals(500, getStatus(pollUrl));
    String body = get(pollUrl);
    OperationOutcome failed = (OperationOutcome) ctx.newJsonParser().parseResource(body);
    assertEquals("processing", failed.getIssueFirstRep().getCode().toCode());
    assertTrue(body.contains("Observation for Patient/dde-limit: IllegalStateException: The search reached the limit of 1000"),
        body);
  }

  /** Runs $provider-member-match for member-1 at payer-a and returns the id of the matched Group. */
  private String matchMember1() throws Exception {
    Group group = matchedGroupOfFirstBundles(1);
    assertEquals("Patient/member-1", group.getMemberFirstRep().getEntity().getReference());
    return group.getIdElement().getIdPart();
  }

  /** Runs $provider-member-match for the first bundles of the fixture and returns the matched Group. */
  private Group matchedGroupOfFirstBundles(int count) throws Exception {
    Parameters request;
    try (InputStream in = getClass().getResourceAsStream("/provider-member-match/request.json")) {
      request = (Parameters) ctx.newJsonParser().parseResource(in);
    }
    request.getParameter().subList(count, request.getParameter().size()).clear();
    HttpPost post = post(serverBase + "/Group/$provider-member-match", request);
    String pollUrl;
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(post)) {
      assertEquals(202, response.getStatusLine().getStatusCode());
      pollUrl = response.getFirstHeader("Content-Location").getValue();
    }
    waitForStatus(pollUrl, 200);
    for (JsonNode output : objectMapper.readTree(get(pollUrl)).get("output")) {
      if (!"Group".equals(output.get("type").asText())) {
        continue;
      }
      for (Group group : resourcesOf(output.get("url").asText(), Group.class)) {
        if (group.getMeta().hasProfile(PROVIDER_MATCH_PROFILE)) {
          return group;
        }
      }
    }
    throw new AssertionError("no matched Group");
  }

  /** The Transmitter record of the export is only in the file, so it has no version. */
  private static boolean isTransmitter(Provenance provenance) {
    return !provenance.getMeta().hasVersionId();
  }

  private Map<String, List<Resource>> outputs(JsonNode manifest) throws Exception {
    Map<String, List<Resource>> files = new HashMap<>();
    for (JsonNode output : manifest.get("output")) {
      assertTrue(files.put(output.get("type").asText(), resourcesOf(output.get("url").asText(), Resource.class)) == null,
          "two files of type " + output.get("type").asText());
    }
    return files;
  }

  private List<OperationOutcome> errors(JsonNode manifest) throws Exception {
    List<OperationOutcome> errors = new ArrayList<>();
    for (JsonNode error : manifest.get("error")) {
      assertEquals("OperationOutcome", error.get("type").asText());
      errors.addAll(resourcesOf(error.get("url").asText(), OperationOutcome.class));
    }
    return errors;
  }

  private List<String> diagnostics(JsonNode manifest) throws Exception {
    return errors(manifest).stream().map(o -> o.getIssueFirstRep().getDiagnostics()).toList();
  }

  private static Set<String> ids(Map<String, List<Resource>> files, String type) {
    return files.getOrDefault(type, List.of()).stream().map(r -> r.getIdElement().getIdPart()).collect(Collectors.toSet());
  }

  private static Resource resource(Map<String, List<Resource>> files, String type, String id) {
    return files.get(type).stream().filter(r -> id.equals(r.getIdElement().getIdPart())).findFirst().orElseThrow();
  }

  private void patient(String id) {
    Patient patient = new Patient();
    patient.setId(id);
    patient.addName().setFamily(id);
    patient.setGender(Enumerations.AdministrativeGender.MALE);
    client.update().resource(patient).execute();
  }

  private void condition(String id, String patient) {
    Condition condition = new Condition();
    condition.setId(id);
    condition.setCode(new CodeableConcept(new Coding(CODES, "C", null)));
    condition.setSubject(new Reference("Patient/" + patient));
    client.update().resource(condition).execute();
  }

  private Encounter encounter(String id, String patient) {
    Encounter encounter = new Encounter();
    encounter.setId(id);
    encounter.setStatus(Encounter.EncounterStatus.FINISHED);
    encounter.setClass_(new Coding("http://terminology.hl7.org/CodeSystem/v3-ActCode", "AMB", null));
    encounter.setSubject(new Reference("Patient/" + patient));
    client.update().resource(encounter).execute();
    return encounter;
  }

  private Observation observation(String id, String patient, String code) {
    Observation observation = new Observation();
    observation.setId(id);
    observation.setStatus(Observation.ObservationStatus.FINAL);
    observation.setCode(new CodeableConcept(new Coding(CODES, code, null)));
    observation.setSubject(new Reference("Patient/" + patient));
    return (Observation) client.update().resource(observation).execute().getResource();
  }

  private void medicationRequest(String id, String patient, MedicationRequest.MedicationRequestStatus status) {
    MedicationRequest request = new MedicationRequest();
    request.setId(id);
    request.setStatus(status);
    request.setIntent(MedicationRequest.MedicationRequestIntent.ORDER);
    request.setMedication(new CodeableConcept(new Coding(CODES, "M", null)));
    request.setSubject(new Reference("Patient/" + patient));
    client.update().resource(request).execute();
  }

  private void provenance(String id, String... targets) {
    client.update().resource(provenanceOf(id, targets)).execute();
  }

  private Provenance provenanceOf(String id, String... targets) {
    Provenance provenance = new Provenance();
    provenance.setId(id);
    for (String target : targets) {
      provenance.addTarget(new Reference(target));
    }
    provenance.setRecorded(new Date());
    provenance.addAgent().setWho(new Reference("Organization/payer-a"));
    return provenance;
  }

  private Coverage coverage(String id, String beneficiary, String subscriber) {
    Coverage coverage = new Coverage();
    coverage.setId(id);
    coverage.setStatus(Coverage.CoverageStatus.ACTIVE);
    coverage.setBeneficiary(new Reference("Patient/" + beneficiary));
    if (subscriber != null) {
      coverage.setSubscriber(new Reference("Patient/" + subscriber));
    }
    coverage.addPayor(new Reference("Organization/payer-a"));
    client.update().resource(coverage).execute();
    return coverage;
  }

  /** Stores a matched Group of payer-a with these members and returns its id. */
  private String matchGroup(String id, String... patients) {
    Group group = new Group();
    group.setId(id);
    group.getMeta().addProfile(PROVIDER_MATCH_PROFILE);
    group.setType(Group.GroupType.PERSON).setActual(true);
    group.setManagingEntity(new Reference("Organization/payer-a"));
    for (String patient : patients) {
      group.addMember().setEntity(new Reference("Patient/" + patient));
    }
    client.update().resource(group).execute();
    return id;
  }

  private String optOutGroup() {
    Group group = new Group();
    group.setId("dde-optout-group");
    group.getMeta().addProfile("http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-member-opt-out");
    group.setType(Group.GroupType.PERSON).setActual(true);
    group.setManagingEntity(new Reference("Organization/payer-a"));
    group.addMember().setEntity(new Reference("Patient/member-2"));
    client.update().resource(group).execute();
    return "dde-optout-group";
  }

  private int groupExportStatus(String groupId) throws Exception {
    HttpGet get = new HttpGet(serverBase + "/Group/" + groupId + "/$export");
    get.setHeader("Prefer", "respond-async");
    get.setHeader("Accept", "application/fhir+json");
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(get)) {
      String body = response.getEntity() == null ? "" : EntityUtils.toString(response.getEntity(), StandardCharsets.UTF_8);
      if (response.getStatusLine().getStatusCode() == 400) {
        assertTrue(body.contains("$davinci-data-export"), body);
      }
      return response.getStatusLine().getStatusCode();
    }
  }

  private void assertKickoff400(String groupId, Parameters request, String bodyPart) throws Exception {
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(exportPost(groupId, request))) {
      String body = EntityUtils.toString(response.getEntity(), StandardCharsets.UTF_8);
      assertEquals(400, response.getStatusLine().getStatusCode(), body);
      assertTrue(body.contains("OperationOutcome"), body);
      assertTrue(body.contains(bodyPart), body);
    }
  }

  private void assertKickoff404(String groupId, Parameters request) throws Exception {
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(exportPost(groupId, request))) {
      EntityUtils.consume(response.getEntity());
      assertEquals(404, response.getStatusLine().getStatusCode());
    }
  }

  private Consent consent(String id, String patient, ConsentProvisionType type) {
    Consent consent = new Consent();
    consent.setId(id);
    consent.setStatus(Consent.ConsentState.ACTIVE);
    consent.setScope(new CodeableConcept().addCoding(
        new Coding("http://terminology.hl7.org/CodeSystem/consentscope", "patient-privacy", null)));
    consent.addCategory().addCoding().setSystem(PURPOSE_CS).setCode("provider-access");
    consent.setPatient(new Reference(patient));
    consent.addOrganization(new Reference("Organization/payer-a"));
    consent.getProvision().setType(type).getPeriod().setStartElement(new DateTimeType("2020-01-01"));
    return consent;
  }

  private Parameters snapshot() {
    Parameters request = new Parameters();
    request.addParameter("exportType", new CanonicalType(SNAPSHOT));
    return request;
  }

  private String runExport(String groupId, Parameters request) throws Exception {
    String pollUrl = kickoff(groupId, request);
    waitForStatus(pollUrl, 200);
    return get(pollUrl);
  }

  private String kickoff(String groupId, Parameters request) throws Exception {
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(exportPost(groupId, request))) {
      String body = response.getEntity() == null ? "" : EntityUtils.toString(response.getEntity(), StandardCharsets.UTF_8);
      assertEquals(202, response.getStatusLine().getStatusCode(), body);
      return response.getFirstHeader("Content-Location").getValue();
    }
  }

  private HttpPost exportPost(String groupId, Parameters request) {
    return post(serverBase + "/Group/" + groupId + "/$davinci-data-export", request);
  }

  private HttpPost post(String url, Parameters request) {
    HttpPost post = new HttpPost(url);
    post.setEntity(new StringEntity(ctx.newJsonParser().encodeResourceToString(request),
        ContentType.create("application/fhir+json", StandardCharsets.UTF_8)));
    post.setHeader("Prefer", "respond-async");
    return post;
  }

  private <T extends org.hl7.fhir.r4.model.Resource> List<T> resourcesOf(String url, Class<T> type) throws Exception {
    HttpGet get = new HttpGet(url);
    get.setHeader("Accept", "application/fhir+ndjson");
    String body;
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(get)) {
      assertEquals(200, response.getStatusLine().getStatusCode(), url);
      body = EntityUtils.toString(response.getEntity(), StandardCharsets.UTF_8);
    }
    List<T> resources = new ArrayList<>();
    for (String line : body.strip().lines().toList()) {
      resources.add(type.cast(ctx.newJsonParser().parseResource(line)));
    }
    return resources;
  }

  private void waitForStatus(String url, int expected) {
    await().atMost(3, TimeUnit.MINUTES).pollInterval(1, TimeUnit.SECONDS).until(() -> {
      try {
        jobMaintenanceService.runActiveJobMaintenancePass();
      } catch (Exception e) {
        // a maintenance pass may already be running; polling continues
      }
      int status = getStatus(url);
      if (status >= 400) {
        throw new IllegalStateException("Job status " + status + ": " + get(url));
      }
      return status == expected;
    });
  }

  private String get(String url) throws Exception {
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(new HttpGet(url))) {
      return EntityUtils.toString(response.getEntity(), StandardCharsets.UTF_8);
    }
  }

  private int getStatus(String url) throws Exception {
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(new HttpGet(url))) {
      EntityUtils.consume(response.getEntity());
      return response.getStatusLine().getStatusCode();
    }
  }
}
