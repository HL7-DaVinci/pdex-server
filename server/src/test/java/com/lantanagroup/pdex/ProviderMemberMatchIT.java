package com.lantanagroup.pdex;

import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

import org.apache.http.client.methods.CloseableHttpResponse;
import org.apache.http.client.methods.HttpDelete;
import org.apache.http.client.methods.HttpGet;
import org.apache.http.client.methods.HttpPost;
import org.apache.http.entity.ContentType;
import org.apache.http.entity.StringEntity;
import org.apache.http.impl.client.CloseableHttpClient;
import org.apache.http.impl.client.HttpClients;
import org.apache.http.util.EntityUtils;
import org.hl7.fhir.instance.model.api.IIdType;
import org.hl7.fhir.r4.model.Bundle;
import org.hl7.fhir.r4.model.Consent;
import org.hl7.fhir.r4.model.Consent.ConsentProvisionType;
import org.hl7.fhir.r4.model.Coverage;
import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.Identifier;
import org.hl7.fhir.r4.model.Patient;
import org.hl7.fhir.r4.model.Reference;
import org.hl7.fhir.r4.model.OperationOutcome;
import org.hl7.fhir.r4.model.Organization;
import org.hl7.fhir.r4.model.Parameters;
import org.hl7.fhir.r4.model.Parameters.ParametersParameterComponent;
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
import ca.uhn.fhir.rest.api.CacheControlDirective;
import ca.uhn.fhir.rest.client.api.IGenericClient;
import ca.uhn.fhir.rest.client.api.ServerValidationModeEnum;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, classes = {Application.class}, properties = {
    "spring.datasource.url=jdbc:h2:mem:dbr4-provider-member-match",
    "hapi.fhir.fhir_version=r4",
    "hapi.fhir.cr.enabled=false",
    "hapi.fhir.cdshooks.enabled=false",
    "hapi.fhir.server_address=",
    "hapi.fhir.custom-bean-packages=com.lantanagroup.pdex"
})
class ProviderMemberMatchIT {

  private static final String PROVIDER_MATCH_PROFILE = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-provider-member-match";
  private static final String OPT_OUT_PROFILE = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-member-opt-out";
  private static final String NPI_SYSTEM = "http://hl7.org/fhir/sid/us-npi";
  private static final String MEMBER_ID_SYSTEM = "http://example.org/lakeshore-health-plan/identifiers/member";
  private static final String PURPOSE_CS = "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/pdex-consent-api-purpose";
  private static final String NO_MATCH_PROFILE = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-provider-member-no-match";
  private static final String MULTI_MATCH_PARAMETERS_PROFILE = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/provider-parameters-multi-member-match-bundle-out";
  private static final String PAYER_B_NPI = "1999900065";
  private static final String PAYER_C_NPI = "1999900073";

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
  void kickOffAnswers202WithStatusUrl() throws Exception {
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(kickoffPost(fixture()))) {
      assertEquals(202, response.getStatusLine().getStatusCode());
      String location = response.getFirstHeader("Content-Location").getValue();
      assertTrue(location.startsWith(serverBase + "/$provider-member-match-poll-status?_jobId="), location);
    }
  }

  @Test
  void kickOffAnswers202AlsoWithoutPrefer() throws Exception {
    HttpPost post = kickoffPost(fixture());
    post.removeHeaders("Prefer");
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(post)) {
      assertEquals(202, response.getStatusLine().getStatusCode());
    }
  }

  @Test
  void missingPartAnswers400() throws Exception {
    Parameters request = fixture();
    request.getParameter().get(0).getPart().removeIf(p -> p.getName().equals("Consent"));
    assertKickoffStatus(request, 400, "Consent");
  }

  @Test
  void noMemberBundleAnswers400() throws Exception {
    assertKickoffStatus(new Parameters(), 400, "MemberBundle");
  }

  @Test
  void manifestHasTheRequiredKeys() throws Exception {
    JsonNode manifest = objectMapper.readTree(runJob(fixture()));
    assertTrue(manifest.has("transactionTime"));
    assertTrue(manifest.get("request").asText().startsWith(serverBase + "/Group/$provider-member-match"));
    assertTrue(manifest.has("requiresAccessToken"));
    assertTrue(manifest.get("output").isArray());
    assertEquals(2, manifest.get("output").size());
    List<String> types = new ArrayList<>();
    for (JsonNode output : manifest.get("output")) {
      types.add(output.get("type").asText());
      assertTrue(output.has("url"));
    }
    assertEquals(List.of("Group", "Parameters"), types.stream().sorted().toList());
    assertTrue(manifest.get("error").isArray());
  }

  @Test
  void matchedGroupHoldsMember1AndIsReadable() throws Exception {
    List<Group> groups = groupsOf(runJob(fixture()));
    Group matched = groupWithProfile(groups, PROVIDER_MATCH_PROFILE);
    List<String> refs = matched.getMember().stream().map(m -> m.getEntity().getReference()).toList();
    assertTrue(refs.contains("Patient/member-1"), refs.toString());
    assertEquals(1, refs.size());
    assertEquals("1999900024", matched.getIdentifierFirstRep().getValue());
    assertEquals("Organization/payer-a", matched.getManagingEntity().getReference());
    assertEquals("match", matched.getCode().getCodingFirstRep().getCode());
    assertEquals("1999900024",
        matched.getCharacteristicFirstRep().getValueReference().getIdentifier().getValue());
    assertNotNull(matched.getIdElement().getIdPart());
    assertEquals(200, getStatus(serverBase + "/Group/" + matched.getIdElement().getIdPart(), null));
  }

  @Test
  void unknownPersonIsNonMatched() throws Exception {
    List<Group> groups = groupsOf(runJob(fixture()));
    Group nonMatched = groupWithProfile(groups, NO_MATCH_PROFILE);
    assertEquals("nomatch", nonMatched.getCode().getCodingFirstRep().getCode());
    assertEquals(2, nonMatched.getMember().size());
    assertTrue(nonMatched.getMemberFirstRep().getEntity().getReference().startsWith("#"));
    assertEquals(2, nonMatched.getContained().size());
    assertEquals(200, getStatus(serverBase + "/Group/" + nonMatched.getIdElement().getIdPart(), null));
  }

  @Test
  void editedCoverageIdentifierIsNonMatched() throws Exception {
    Parameters request = fixture();
    request.getParameter().subList(1, 4).clear();
    Coverage coverage = (Coverage) part(request.getParameter().get(0), "CoverageToMatch").getResource();
    coverage.setSubscriberId("LHP-000000");

    List<Group> groups = groupsOf(runJob(request));
    assertTrue(groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getMember().isEmpty());
    assertEquals(1, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
  }

  @Test
  void subscriberIdAloneMatches() throws Exception {
    Parameters request = fixture();
    request.getParameter().subList(1, 4).clear();
    Coverage coverage = (Coverage) part(request.getParameter().get(0), "CoverageToMatch").getResource();
    assertTrue(coverage.getIdentifier().isEmpty());
    assertEquals("LHP-204817", coverage.getSubscriberId());

    Group matched = groupWithProfile(groupsOf(runJob(request)), PROVIDER_MATCH_PROFILE);
    assertEquals("Patient/member-1", matched.getMemberFirstRep().getEntity().getReference());
  }

  @Test
  void emptyMatchStillEmitsMatchedGroup() throws Exception {
    Parameters request = fixture();
    request.getParameter().subList(0, 3).clear();

    List<Group> groups = groupsOf(runJob(request));
    Group matched = groupWithProfile(groups, PROVIDER_MATCH_PROFILE);
    assertTrue(matched.getMember().isEmpty());
    assertNotNull(matched.getIdElement().getIdPart());
    assertEquals(1, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
  }

  @Test
  void fileReadWithNdjsonAcceptGivesNdjson() throws Exception {
    String url = outputUrl(runJob(fixture()), "Group");
    try (CloseableHttpClient http = HttpClients.createDefault()) {
      HttpGet get = new HttpGet(url);
      get.setHeader("Accept", "application/fhir+ndjson");
      try (CloseableHttpResponse response = http.execute(get)) {
        assertEquals(200, response.getStatusLine().getStatusCode());
        String body = EntityUtils.toString(response.getEntity(), StandardCharsets.UTF_8);
        String[] lines = body.strip().split("\n");
        assertTrue(lines.length >= 2);
        for (String line : lines) {
          assertTrue(ctx.newJsonParser().parseResource(line) instanceof Group);
        }
      }
    }
  }

  @Test
  void deleteAfterCompletionGives202Then404() throws Exception {
    String pollUrl = kickoff(fixture());
    waitForStatus(pollUrl, 200);
    String manifest = get(pollUrl);
    List<String> fileUrls = List.of(outputUrl(manifest, "Group"), outputUrl(manifest, "Parameters"));

    assertEquals(202, deleteStatus(pollUrl));
    assertEquals(404, getStatus(pollUrl, null));
    for (String fileUrl : fileUrls) {
      int fileStatus = getStatus(fileUrl, "application/fhir+ndjson");
      assertTrue(fileStatus == 404 || fileStatus == 410, fileUrl + " status " + fileStatus);
    }
  }

  @Test
  void deleteRightAfterKickOffGives202Then404() throws Exception {
    String pollUrl = kickoff(fixture());
    assertEquals(202, deleteStatus(pollUrl));
    assertEquals(404, getStatus(pollUrl, null));
  }

  @Test
  void statusUrlOfAnotherJobDefinitionAnswers404() throws Exception {
    HttpPost post = new HttpPost(serverBase + "/Group/$bulk-member-match");
    post.setHeader("Prefer", "respond-async");
    post.setEntity(new StringEntity(ctx.newJsonParser().encodeResourceToString(fixture()),
        ContentType.create("application/fhir+json", StandardCharsets.UTF_8)));
    String bulkLocation;
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(post)) {
      assertEquals(202, response.getStatusLine().getStatusCode());
      bulkLocation = response.getFirstHeader("Content-Location").getValue();
    }
    String jobId = bulkLocation.substring(bulkLocation.indexOf("_jobId=") + 7);
    assertEquals(404, getStatus(serverBase + "/$provider-member-match-poll-status?_jobId=" + jobId, null));
  }

  @Test
  void identifierWithSystemAndNoValueIsNonMatched() throws Exception {
    Parameters request = singleMember();
    Coverage coverage = coverageOf(request);
    coverage.setSubscriberId(null);
    coverage.addIdentifier().setSystem(MEMBER_ID_SYSTEM);

    List<Group> groups = groupsOf(runJob(request));
    assertTrue(groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getMember().isEmpty());
    assertEquals(1, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
  }

  @Test
  void twoMembersWithTheSameSubmittedPatientIdKeepTheirOwnData() throws Exception {
    assertTwoUnknownPersonsKeepOwnData("same-id");
  }

  @Test
  void deleteWhenResultBinaryIsAlreadyGoneGives202Then404() throws Exception {
    String pollUrl = kickoff(fixture());
    waitForStatus(pollUrl, 200);
    String manifest = get(pollUrl);
    String fileUrl = outputUrl(manifest, "Group");
    String parametersUrl = outputUrl(manifest, "Parameters");
    client.delete().resourceById("Binary", fileUrl.substring(fileUrl.lastIndexOf('/') + 1)).execute();

    assertEquals(202, deleteStatus(pollUrl));
    assertEquals(404, getStatus(pollUrl, null));
    int parametersStatus = getStatus(parametersUrl, "application/fhir+ndjson");
    assertTrue(parametersStatus == 404 || parametersStatus == 410, "Parameters file status " + parametersStatus);
  }

  @Test
  void bodyThatIsNotParametersAnswers400() throws Exception {
    HttpPost post = new HttpPost(serverBase + "/Group/$provider-member-match");
    post.setHeader("Prefer", "respond-async");
    post.setEntity(new StringEntity(ctx.newJsonParser().encodeResourceToString(new Patient()),
        ContentType.create("application/fhir+json", StandardCharsets.UTF_8)));
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(post)) {
      assertEquals(400, response.getStatusLine().getStatusCode());
    }
  }

  @Test
  void partWithWrongResourceTypeAnswers400() throws Exception {
    Parameters request = fixture();
    part(request.getParameter().get(0), "MemberPatient").setResource(new Coverage());
    assertKickoffStatus(request, 400, "MemberPatient");
  }

  @Test
  void fixtureGivesThreeBuckets() throws Exception {
    List<Group> groups = groupsOf(runJob(fixture()));
    assertEquals(3, groups.size());
    assertTrue(groups.get(0).getMeta().hasProfile(PROVIDER_MATCH_PROFILE));
    assertTrue(groups.get(1).getMeta().hasProfile(NO_MATCH_PROFILE));
    assertTrue(groups.get(2).getMeta().hasProfile(OPT_OUT_PROFILE));

    Group matched = groups.get(0);
    assertEquals(1, matched.getMember().size());
    assertEquals("Patient/member-1", matched.getMemberFirstRep().getEntity().getReference());

    Group optOut = groups.get(2);
    assertEquals("consentconstraint", optOut.getCode().getCodingFirstRep().getCode());
    assertEquals(1, optOut.getMember().size());
    assertEquals("Patient/member-2", optOut.getMemberFirstRep().getEntity().getReference());
    assertEquals(200, getStatus(serverBase + "/Group/" + optOut.getIdElement().getIdPart(), null));

    Group nonMatched = groups.get(1);
    assertEquals(2, nonMatched.getMember().size());
    Parameters submitted = fixture();
    List<String> expectedFamilies = List.of(
        ((Patient) part(submitted.getParameter().get(2), "MemberPatient").getResource()).getNameFirstRep().getFamily(),
        ((Patient) part(submitted.getParameter().get(3), "MemberPatient").getResource()).getNameFirstRep().getFamily());
    List<String> containedFamilies = nonMatched.getContained().stream()
        .map(c -> ((Patient) c).getNameFirstRep().getFamily()).sorted().toList();
    assertEquals(expectedFamilies.stream().sorted().toList(), containedFamilies);
    for (Group other : List.of(groups.get(0), groups.get(1))) {
      assertFalse(ctx.newJsonParser().encodeResourceToString(other).contains("Patient/member-2"));
    }
  }

  @Test
  void errorFileGivesTheReasonOfEachNotMatchedMember() throws Exception {
    String manifest = runJob(fixture());
    JsonNode error = objectMapper.readTree(manifest).get("error");
    assertEquals(1, error.size(), manifest);
    assertEquals("OperationOutcome", error.get(0).get("type").asText());
    List<OperationOutcome.OperationOutcomeIssueComponent> issues = ndjsonOf(manifest, "OperationOutcome").strip().lines()
        .map(line -> ((OperationOutcome) ctx.newJsonParser().parseResource(line)).getIssueFirstRep()).toList();
    assertEquals(2, issues.size());
    assertEquals(OperationOutcome.IssueType.BUSINESSRULE, issues.get(0).getCode());
    assertEquals("MemberBundle 3 (member id LHP-427905): no NPI in common with the treatment relationship list",
        issues.get(0).getDiagnostics());
    assertEquals("Parameters.parameter[2]", issues.get(0).getExpression().get(0).getValue());
    assertEquals(OperationOutcome.IssueType.NOTFOUND, issues.get(1).getCode());
    assertEquals("MemberBundle 4 (member id LHP-999001): no active Coverage with this member id for the payer",
        issues.get(1).getDiagnostics());
    assertEquals("Parameters.parameter[3]", issues.get(1).getExpression().get(0).getValue());
    for (OperationOutcome.OperationOutcomeIssueComponent issue : issues) {
      assertEquals(OperationOutcome.IssueSeverity.INFORMATION, issue.getSeverity());
    }

    JsonNode matchedOnly = objectMapper.readTree(runJob(singleMember()));
    assertEquals(0, matchedOnly.get("error").size(), matchedOnly.toString());
  }

  @Test
  void errorFileExpressionCountsAParameterBeforeTheMemberBundles() throws Exception {
    Parameters request = memberOfFixture(3);
    request.getParameter().add(0, new ParametersParameterComponent().setName("note")
        .setValue(new org.hl7.fhir.r4.model.StringType("not a MemberBundle")));

    OperationOutcome outcome = (OperationOutcome) ctx.newJsonParser()
        .parseResource(ndjsonOf(runJob(request), "OperationOutcome").strip());
    assertEquals("MemberBundle 1 (member id LHP-999001): no active Coverage with this member id for the payer",
        outcome.getIssueFirstRep().getDiagnostics());
    assertEquals("Parameters.parameter[1]", outcome.getIssueFirstRep().getExpression().get(0).getValue());
  }

  @Test
  void optOutGroupHasNoConsentDetail() throws Exception {
    Parameters request = fixture();
    request.getParameter().remove(3);
    request.getParameter().remove(2);
    request.getParameter().remove(0);

    String manifest = runJob(request);
    String line = ndjsonOf(manifest).lines().filter(l -> l.contains(OPT_OUT_PROFILE)).findFirst().orElseThrow();
    Group optOut = groupWithProfile(groupsOf(manifest), OPT_OUT_PROFILE);
    assertTrue(optOut.getActive());
    assertEquals(1, optOut.getQuantity());
    assertEquals("Organization/payer-a", optOut.getManagingEntity().getReference());
    assertTrue(optOut.getContained().isEmpty());
    assertTrue(optOut.getExtension().isEmpty());
    assertTrue(optOut.getIdentifier().isEmpty());
    assertFalse(optOut.hasText());
    assertEquals(1, optOut.getCharacteristic().size());
    Group.GroupCharacteristicComponent characteristic = optOut.getCharacteristicFirstRep();
    assertEquals("consentconstraint", characteristic.getCode().getCodingFirstRep().getCode());
    assertEquals("purpose-specific", characteristic.getValueCodeableConcept().getCodingFirstRep().getCode());
    assertFalse(characteristic.getExclude());
    assertTrue(characteristic.getExtension().isEmpty());
    assertFalse(characteristic.hasPeriod());
    assertEquals(1, optOut.getMember().size());
    Reference entity = optOut.getMemberFirstRep().getEntity();
    assertEquals("Patient/member-2", entity.getReference());
    assertTrue(entity.getExtension().isEmpty());
    assertFalse(entity.hasIdentifier());
    assertFalse(entity.hasDisplay());
    assertFalse(line.contains("Consent/"));
    assertFalse(line.contains("provider-optout"));
  }

  @Test
  void attestationWithOtherNpiIsNonMatched() throws Exception {
    Parameters request = singleMember();
    Consent attestation = attestationOf(request);
    attestation.getPerformerFirstRep().getIdentifier().setValue("1999900099");
    attestation.getOrganizationFirstRep().getIdentifier().setValue("1999900098");

    assertEquals(0, groupWithProfile(groupsOf(runJob(request)), PROVIDER_MATCH_PROFILE).getMember().size());
  }

  @Test
  void organizationNpiAloneMatches() throws Exception {
    Parameters request = singleMember();
    attestationOf(request).getPerformerFirstRep().getIdentifier().setValue("1999900099");

    assertEquals(1, groupWithProfile(groupsOf(runJob(request)), PROVIDER_MATCH_PROFILE).getMember().size());
  }

  @Test
  void practitionerNpiAloneMatches() throws Exception {
    Parameters request = singleMember();
    attestationOf(request).getOrganizationFirstRep().getIdentifier().setValue("1999900098");

    assertEquals(1, groupWithProfile(groupsOf(runJob(request)), PROVIDER_MATCH_PROFILE).getMember().size());
  }

  @Test
  void eachProviderMatchesOnlyTheMembersOfItsOwnTreatmentRelationship() throws Exception {
    assertEquals(List.of("Patient/member-3"), matchedMembers(memberOfFixture(2), "1999900057", "1999900040"));
    assertEquals(List.of(), matchedMembers(memberOfFixture(0), "1999900057", "1999900040"));
    assertEquals(List.of(), matchedMembers(memberOfFixture(2), "1999900032", "1999900024"));
  }

  @Test
  void denyAttestationIsNonMatched() throws Exception {
    Parameters request = singleMember();
    attestationOf(request).getProvision().setType(ConsentProvisionType.DENY);

    List<Group> groups = groupsOf(runJob(request));
    assertEquals(0, groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getMember().size());
    assertEquals(1, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
  }

  @Test
  void laterPermitAfterDenyIsMatched() throws Exception {
    Parameters request = seedOwnMember("later", true, false);
    putConsent("pmm-later-deny", "later", ConsentProvisionType.DENY, "2026-11-01T00:00:00Z");

    assertEquals("Patient/pmm-later-patient",
        groupWithProfile(groupsOf(runJob(request)), OPT_OUT_PROFILE).getMemberFirstRep().getEntity().getReference());

    putConsent("pmm-later-permit", "later", ConsentProvisionType.PERMIT, "2026-12-01T00:00:00Z");

    Group matched = groupWithProfile(groupsOf(runJob(request)), PROVIDER_MATCH_PROFILE);
    assertEquals("Patient/pmm-later-patient", matched.getMemberFirstRep().getEntity().getReference());
  }

  @Test
  void olderPermitWrittenLaterStaysConsentConstrained() throws Exception {
    Parameters request = seedOwnMember("older", true, false);
    putConsent("pmm-older-deny", "older", ConsentProvisionType.DENY, "2026-12-01T00:00:00Z");
    Thread.sleep(50);
    putConsent("pmm-older-permit", "older", ConsentProvisionType.PERMIT, "2026-11-01T00:00:00Z");

    List<Group> groups = groupsOf(runJob(request));
    assertEquals("Patient/pmm-older-patient",
        groupWithProfile(groups, OPT_OUT_PROFILE).getMemberFirstRep().getEntity().getReference());
    assertTrue(groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getMember().isEmpty());
  }

  @Test
  void partialDateDenyNewerThanPermitIsConsentConstrained() throws Exception {
    Parameters request = seedOwnMember("partial", true, false);
    putConsent("pmm-partial-deny", "partial", ConsentProvisionType.DENY, "2026-12");
    putConsent("pmm-partial-permit", "partial", ConsentProvisionType.PERMIT, "2026-11-01");

    assertEquals("Patient/pmm-partial-patient", groupWithProfile(groupsOf(runJob(request)), OPT_OUT_PROFILE)
        .getMemberFirstRep().getEntity().getReference());
  }

  @Test
  void newerDenyWithNoOffsetAfterPermitIsConsentConstrained() throws Exception {
    Parameters request = seedOwnMember("nooffset", true, false);
    putConsent("pmm-nooffset-permit", "nooffset", ConsentProvisionType.PERMIT, "2026-11-01T00:00:00Z");
    putConsent("pmm-nooffset-deny", "nooffset", ConsentProvisionType.DENY, "2026-12-10T00:00:00");

    assertEquals("Patient/pmm-nooffset-patient", groupWithProfile(groupsOf(runJob(request)), OPT_OUT_PROFILE)
        .getMemberFirstRep().getEntity().getReference());
  }

  @Test
  void permitThatStartsInTheFutureLeavesTheDenyInForce() throws Exception {
    Parameters request = seedOwnMember("future", true, false);
    putConsent("pmm-future-deny", "future", ConsentProvisionType.DENY, "2026-11-01T00:00:00Z");
    putConsent("pmm-future-permit", "future", ConsentProvisionType.PERMIT, "2999-01-01T00:00:00Z");

    assertEquals("Patient/pmm-future-patient", groupWithProfile(groupsOf(runJob(request)), OPT_OUT_PROFILE)
        .getMemberFirstRep().getEntity().getReference());
  }

  @Test
  void listWithExcludedCharacteristicIsNonMatched() throws Exception {
    Parameters request = seedOwnMember("excluded", true, true);

    List<Group> groups = groupsOf(runJob(request));
    assertTrue(groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getMember().isEmpty());
    assertEquals(1, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
  }

  @Test
  void blankSubscriberIdAndNoIdentifierIsNonMatched() throws Exception {
    Parameters request = singleMember();
    coverageOf(request).setSubscriberId("  ");

    List<Group> groups = groupsOf(runJob(request));
    assertTrue(groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getMember().isEmpty());
    assertEquals(1, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
  }

  @Test
  void twoMembersWithNoPatientIdKeepTheirOwnData() throws Exception {
    assertTwoUnknownPersonsKeepOwnData(null);
  }

  @Test
  void generatedContainedIdDoesNotCollideWithASubmittedId() throws Exception {
    Parameters request = fixture();
    request.getParameter().subList(0, 3).clear();
    request.addParameter(request.getParameter().get(0).copy());
    ((Patient) part(request.getParameter().get(0), "MemberPatient").getResource()).setId("member-2");
    ((Patient) part(request.getParameter().get(1), "MemberPatient").getResource()).setId((String) null);

    Group nonMatched = groupWithProfile(groupsOf(runJob(request)), NO_MATCH_PROFILE);
    List<String> ids = nonMatched.getContained().stream()
        .map(c -> c.getIdElement().getIdPart().replaceFirst("^#", "")).toList();
    assertEquals(2, ids.size());
    assertEquals(2, ids.stream().distinct().count());
  }

  @Test
  void cancelledCoverageIsNonMatched() throws Exception {
    Parameters request = seedOwnMember("cancelled", true, false);
    Coverage stored = client.read().resource(Coverage.class).withId("pmm-cancelled-coverage").execute();
    stored.setStatus(Coverage.CoverageStatus.CANCELLED);
    client.update().resource(stored).execute();

    List<Group> groups = groupsOf(runJob(request));
    assertTrue(groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getMember().isEmpty());
    assertEquals(1, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
  }

  @Test
  void requesterIsTheNpiNotAnotherIdentifier() throws Exception {
    Parameters request = singleMember();
    Consent attestation = attestationOf(request);
    attestation.getOrganization().clear();
    attestation.addOrganization().getIdentifier().setSystem("urn:example:tax-id").setValue("TAX-1");
    attestation.addOrganization().getIdentifier().setSystem(NPI_SYSTEM).setValue("1999900024");

    Group matched = groupWithProfile(groupsOf(runJob(request)), PROVIDER_MATCH_PROFILE);
    assertEquals(NPI_SYSTEM, matched.getIdentifierFirstRep().getSystem());
    assertEquals("1999900024", matched.getIdentifierFirstRep().getValue());
  }

  @Test
  void statusWithoutJobIdAnswers400() throws Exception {
    assertEquals(400, getStatus(serverBase + "/$provider-member-match-poll-status", null));
    assertEquals(400, getStatus(serverBase + "/$provider-member-match-poll-status?_jobId=", null));
  }

  @Test
  void offsetDateTimeIsComparedAsAnInstant() throws Exception {
    Parameters later = seedOwnMember("offa", true, false);
    putConsent("pmm-offa-deny", "offa", ConsentProvisionType.DENY, "2026-12-01T00:30:00+05:00");
    putConsent("pmm-offa-permit", "offa", ConsentProvisionType.PERMIT, "2026-11-30T20:00:00Z");
    assertEquals("Patient/pmm-offa-patient", groupWithProfile(groupsOf(runJob(later)), PROVIDER_MATCH_PROFILE)
        .getMemberFirstRep().getEntity().getReference());

    Parameters earlier = seedOwnMember("offb", true, false);
    putConsent("pmm-offb-deny", "offb", ConsentProvisionType.DENY, "2026-12-01T01:30:00+05:00");
    putConsent("pmm-offb-permit", "offb", ConsentProvisionType.PERMIT, "2026-11-30T20:00:00Z");
    assertEquals("Patient/pmm-offb-patient", groupWithProfile(groupsOf(runJob(earlier)), OPT_OUT_PROFILE)
        .getMemberFirstRep().getEntity().getReference());
  }

  @Test
  void payerNamedByIdentifierOnlyIsConsentConstrained() throws Exception {
    Parameters request = seedOwnMember("byid", true, false);
    Reference byIdentifier = new Reference();
    byIdentifier.getIdentifier().setSystem(NPI_SYSTEM).setValue("1999900016");
    putConsent("pmm-byid-deny", "byid", ConsentProvisionType.DENY, "2026-12-01T00:00:00Z", byIdentifier);

    assertEquals("Patient/pmm-byid-patient", groupWithProfile(groupsOf(runJob(request)), OPT_OUT_PROFILE)
        .getMemberFirstRep().getEntity().getReference());
  }

  @Test
  void samePatientMatchedTwiceAppearsOnce() throws Exception {
    Parameters request = fixture();
    request.getParameter().subList(1, 4).clear();
    request.addParameter(request.getParameter().get(0).copy());

    Group matched = groupWithProfile(groupsOf(runJob(request)), PROVIDER_MATCH_PROFILE);
    assertEquals(1, matched.getMember().size());
    assertEquals(1, matched.getContained().size());
  }

  @Test
  void parametersFileWrapsTheSameGroups() throws Exception {
    String manifest = runJob(fixture());
    List<Group> groups = groupsOf(manifest);
    Parameters result = parametersOf(manifest);

    assertTrue(result.getMeta().hasProfile(MULTI_MATCH_PARAMETERS_PROFILE));
    assertEquals(List.of("ConsentConstrainedMembers", "MatchedMembers", "NonMatchedMembers"),
        result.getParameter().stream().map(ParametersParameterComponent::getName).sorted().toList());
    assertEquals(groups.stream().map(g -> g.getIdElement().getIdPart()).sorted().toList(),
        result.getParameter().stream().map(p -> p.getResource().getIdElement().getIdPart()).sorted().toList());
    assertProfilesByName(result);
    for (ParametersParameterComponent parameter : result.getParameter()) {
      Group wrapped = (Group) parameter.getResource();
      Group line = groups.stream()
          .filter(g -> g.getIdElement().getIdPart().equals(wrapped.getIdElement().getIdPart()))
          .findFirst().orElseThrow();
      assertEquals(ctx.newJsonParser().encodeResourceToString(line), ctx.newJsonParser().encodeResourceToString(wrapped));
      for (Group.GroupMemberComponent member : wrapped.getMember()) {
        String ref = member.getEntity().getReference();
        if (ref.startsWith("#")) {
          assertTrue(wrapped.getContained().stream()
              .anyMatch(c -> ref.substring(1).equals(c.getIdElement().getIdPart().replaceFirst("^#", ""))), ref);
        }
      }
    }
  }

  @Test
  void parametersWithoutNonMatchedMembersNameTheOptOutGroup() throws Exception {
    Parameters request = fixture();
    request.getParameter().subList(2, 4).clear();

    Parameters result = parametersOf(runJob(request));
    assertEquals(List.of("MatchedMembers", "ConsentConstrainedMembers"),
        result.getParameter().stream().map(ParametersParameterComponent::getName).toList());
    Group optOut = (Group) result.getParameter().get(1).getResource();
    assertTrue(optOut.getMeta().hasProfile(OPT_OUT_PROFILE));
    assertTrue(((Group) result.getParameter().get(0).getResource()).getMeta().hasProfile(PROVIDER_MATCH_PROFILE));
  }

  @Test
  void parametersWithNoMatchedMemberStillHaveMatchedMembers() throws Exception {
    Parameters request = fixture();
    request.getParameter().subList(0, 3).clear();

    Parameters result = parametersOf(runJob(request));
    assertEquals(List.of("MatchedMembers", "NonMatchedMembers"),
        result.getParameter().stream().map(ParametersParameterComponent::getName).toList());
    assertTrue(((Group) result.getParameter().get(0).getResource()).getMember().isEmpty());
    assertProfilesByName(result);
  }

  @Test
  void displayOnlyPayorIsNonMatchedUnderThatDisplay() throws Exception {
    Parameters request = singleMember();
    setPayor(request, 0, new Reference().setDisplay("Lakeshore Health Plan"));
    List<Group> groups = groupsOf(runJob(request));
    assertTrue(groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getMember().isEmpty());
    assertEquals(1, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
    for (Group group : groups) {
      assertEquals("Lakeshore Health Plan", group.getManagingEntity().getDisplay());
      assertNull(group.getManagingEntity().getReference());
    }
  }

  @Test
  void memberWithoutPayorAnswers400() throws Exception {
    Parameters empty = singleMember();
    setPayor(empty, 0, new Reference());
    assertKickoffStatus(empty, 400, "MemberBundle[1]");
    assertKickoffStatus(empty, 400, "has no payor");

    Parameters cleared = singleMember();
    coverageOf(cleared).getPayor().clear();
    assertKickoffStatus(cleared, 400, "MemberBundle[1]");
    assertKickoffStatus(cleared, 400, "has no payor");

    Parameters second = fixture();
    ((Coverage) part(second.getParameter().get(1), "CoverageToMatch").getResource()).getPayor().clear();
    assertKickoffStatus(second, 400, "MemberBundle[2]");
    assertKickoffStatus(second, 400, "has no payor");
  }

  @Test
  void formsThatNameNoPayerAreNonMatched() throws Exception {
    Identifier npiOfPayerA = new Identifier().setSystem(NPI_SYSTEM).setValue("1999900016");
    List<Reference> forms = List.of(
        new Reference("Organization/provider-a"),
        new Reference("Organization/no-such-organization"),
        new Reference("https://example.org/fhir/Organization/payer-a"),
        new Reference(serverBase + "2/Organization/payer-a"),
        new Reference().setIdentifier(new Identifier().setValue("1999900016")),
        new Reference().setIdentifier(new Identifier().setSystem(NPI_SYSTEM)),
        new Reference().setIdentifier(new Identifier().setSystem(NPI_SYSTEM).setValue("0000000000")),
        new Reference("Organization/provider-a").setIdentifier(npiOfPayerA));
    for (Reference form : forms) {
      Parameters request = singleMember();
      setPayor(request, 0, form.copy());
      List<Group> groups = groupsOf(runJob(request));
      String label = form.getReference() + " " + form.getIdentifier().getSystem() + "|" + form.getIdentifier().getValue();
      assertTrue(groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getMember().isEmpty(), label);
      assertEquals(1, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size(), label);
      Reference managingEntity = groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getManagingEntity();
      assertNull(managingEntity.getReference(), label);
      if (form.hasIdentifier()) {
        assertTrue(form.getIdentifier().equalsDeep(managingEntity.getIdentifier()), label);
      } else {
        assertEquals(form.getReference(), managingEntity.getDisplay(), label);
      }
    }
  }

  @Test
  void firstMemberThatNamesAPayerSetsThePayerOfTheRequest() throws Exception {
    List<Group> groups = groupsOf(runJob(member1AtPayerAAndPayerC(false)));
    assertEquals("Organization/payer-a", groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getManagingEntity().getReference());
    assertEquals(1, groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getMember().size());
    assertEquals(1, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
  }

  @Test
  void reversedOrderMakesTheOtherPayerThePayerOfTheRequest() throws Exception {
    List<Group> groups = groupsOf(runJob(member1AtPayerAAndPayerC(true)));
    assertEquals("Organization/payer-c", groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getManagingEntity().getReference());
    assertEquals(1, groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getMember().size());
    assertEquals(1, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
  }

  @Test
  void igExamplePayorsUnknownToTheServerAreNonMatched() throws Exception {
    Parameters request = fixture();
    request.getParameter().subList(2, 4).clear();
    setPayor(request, 0, new Reference().setDisplay("Previous Health Plan")
        .setIdentifier(new Identifier().setSystem(NPI_SYSTEM).setValue("9876543210")));
    setPayor(request, 1, new Reference().setDisplay("Another Health Plan")
        .setIdentifier(new Identifier().setSystem(NPI_SYSTEM).setValue("1111111111")));
    List<Group> groups = groupsOf(runJob(request));
    Group matched = groupWithProfile(groups, PROVIDER_MATCH_PROFILE);
    assertTrue(matched.getMember().isEmpty());
    assertEquals(2, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
    assertEquals("9876543210", matched.getManagingEntity().getIdentifier().getValue());
    assertEquals("Previous Health Plan", matched.getManagingEntity().getDisplay());
  }

  @Test
  void searchLimitInTheEvaluationFailsTheJob() throws Exception {
    Parameters request = seedOwnMember("limit", true, false);
    Bundle consents = new Bundle().setType(Bundle.BundleType.TRANSACTION);
    for (int i = 0; i < 1000; i++) {
      consents.addEntry()
          .setResource(consent("pmm-limit-" + i, "limit", ConsentProvisionType.PERMIT, "2026-01-01",
              new Reference("Organization/payer-a")))
          .getRequest().setMethod(Bundle.HTTPVerb.PUT).setUrl("Consent/pmm-limit-" + i);
    }
    client.transaction().withBundle(consents).execute();

    String pollUrl = kickoff(request);
    await().atMost(3, TimeUnit.MINUTES).pollInterval(1, TimeUnit.SECONDS).until(() -> {
      try {
        jobMaintenanceService.runActiveJobMaintenancePass();
      } catch (Exception e) {
        // a maintenance pass may already be running; polling continues
      }
      return getStatus(pollUrl, null) != 202;
    });
    assertEquals(500, getStatus(pollUrl, null));
    String body = get(pollUrl);
    assertTrue(body.contains("OperationOutcome"), body);
    assertTrue(body.contains("JobExecutionFailedException: MemberBundle[1]"), body);
    assertTrue(body.contains("MemberBundle[1] (member id PMM-LIMIT-1): IllegalStateException: "
        + "The Consent search reached the limit of 1000"), body);
  }

  /** Two copies of member-1: one with the payer-a coverage, one with the payer-c coverage. */
  private Parameters member1AtPayerAAndPayerC(boolean payerCFirst) throws Exception {
    Parameters request = singleMember();
    request.addParameter(request.getParameter().get(0).copy());
    int payerCIndex = payerCFirst ? 0 : 1;
    Coverage payerCCoverage = (Coverage) part(request.getParameter().get(payerCIndex), "CoverageToMatch").getResource();
    payerCCoverage.setSubscriberId("CV-771408");
    setPayor(request, payerCIndex, new Reference().setIdentifier(new Identifier().setSystem(NPI_SYSTEM).setValue(PAYER_C_NPI)));
    return request;
  }

  @Test
  void member1MatchesUnderPayerC() throws Exception {
    Parameters request = singleMember();
    coverageOf(request).setSubscriberId("CV-771408");
    setPayor(request, 0, new Reference().setIdentifier(new Identifier().setSystem(NPI_SYSTEM).setValue(PAYER_C_NPI)));
    Group matched = groupWithProfile(groupsOf(runJob(request)), PROVIDER_MATCH_PROFILE);
    assertEquals("Patient/member-1", matched.getMemberFirstRep().getEntity().getReference());
    assertEquals("Organization/payer-c", matched.getManagingEntity().getReference());
  }

  @Test
  void memberIdOfAnotherPayerIsNonMatched() throws Exception {
    // LHP-204817 is the member id of member-1 at payer-a
    Parameters request = singleMember();
    setPayor(request, 0, new Reference().setIdentifier(new Identifier().setSystem(NPI_SYSTEM).setValue(PAYER_C_NPI)));
    List<Group> groups = groupsOf(runJob(request));
    assertTrue(groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getMember().isEmpty());
    assertEquals(1, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
  }

  @Test
  void listOfAnotherPayerDoesNotCount() throws Exception {
    Parameters request = seedOwnMember("otherlist", "payer-c", "payer-a", true, false);
    List<Group> groups = groupsOf(runJob(request));
    assertTrue(groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getMember().isEmpty());
    assertEquals(1, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
  }

  @Test
  void listWithNoManagingEntityDoesNotCount() throws Exception {
    Parameters request = seedOwnMember("nomanaging", "payer-a", null, true, false);
    List<Group> groups = groupsOf(runJob(request));
    assertTrue(groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getMember().isEmpty());
    assertEquals(1, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
  }

  @Test
  void optOutForAnotherPayerDoesNotConstrain() throws Exception {
    Parameters request = seedOwnMember("otheroptout", "payer-c", "payer-c", true, false);
    putConsent("pmm-otheroptout-deny", "otheroptout", ConsentProvisionType.DENY, "2026-01-01");
    Group matched = groupWithProfile(groupsOf(runJob(request)), PROVIDER_MATCH_PROFILE);
    assertEquals(1, matched.getMember().size());
    assertEquals("Organization/payer-c", matched.getManagingEntity().getReference());
  }

  @Test
  void storedCoverageWithIdentifierOnlyPayorMatches() throws Exception {
    Parameters request = seedOwnMember("idpayor", "payer-a", "payer-a", true, false);
    Coverage stored = client.read().resource(Coverage.class).withId("pmm-idpayor-coverage").execute();
    stored.getPayor().clear();
    stored.addPayor(new Reference().setIdentifier(new Identifier().setSystem(NPI_SYSTEM).setValue("1999900016")));
    client.update().resource(stored).execute();
    assertEquals(1, groupWithProfile(groupsOf(runJob(request)), PROVIDER_MATCH_PROFILE).getMember().size());
  }

  @Test
  void payorByRelativeReferenceNamesThePayer() throws Exception {
    Parameters request = singleMember();
    setPayor(request, 0, new Reference("Organization/payer-a"));
    Group matched = groupWithProfile(groupsOf(runJob(request)), PROVIDER_MATCH_PROFILE);
    assertEquals(1, matched.getMember().size());
    assertEquals("Organization/payer-a", matched.getManagingEntity().getReference());
  }

  @Test
  void payorByFullUrlOfThisServerNamesThePayer() throws Exception {
    Parameters request = singleMember();
    setPayor(request, 0, new Reference(serverBase + "/Organization/payer-a"));
    Group matched = groupWithProfile(groupsOf(runJob(request)), PROVIDER_MATCH_PROFILE);
    assertEquals(1, matched.getMember().size());
    assertEquals("Organization/payer-a", matched.getManagingEntity().getReference());
  }

  @Test
  void sharedNpiResolvesToThePayerOrganization() throws Exception {
    Organization provider = new Organization().setName("Provider with the NPI of payer-b");
    provider.addType().addCoding().setSystem("http://terminology.hl7.org/CodeSystem/organization-type").setCode("prov");
    provider.addIdentifier().setSystem(NPI_SYSTEM).setValue(PAYER_B_NPI);
    IIdType providerId = client.create().resource(provider).execute().getId().toUnqualifiedVersionless();
    try {
      assertEquals(2, client.search().forResource(Organization.class)
          .where(Organization.IDENTIFIER.exactly().systemAndIdentifier(NPI_SYSTEM, PAYER_B_NPI))
          .cacheControl(CacheControlDirective.noCache()).returnBundle(Bundle.class).execute().getEntry().size());
      Parameters request = singleMember();
      setPayor(request, 0, new Reference().setIdentifier(new Identifier().setSystem(NPI_SYSTEM).setValue(PAYER_B_NPI)));
      List<Group> groups = groupsOf(runJob(request));
      for (Group group : groups) {
        assertEquals("Organization/payer-b", group.getManagingEntity().getReference());
      }
      assertTrue(groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getMember().isEmpty());
      assertEquals(1, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
    } finally {
      client.delete().resourceById(providerId).execute();
    }
  }

  @Test
  void memberWithoutAPayerIsNonMatchedNextToAValidMember() throws Exception {
    Parameters request = fixture();
    setPayor(request, 0, new Reference().setDisplay("Lakeshore Health Plan"));
    List<Group> groups = groupsOf(runJob(request));
    assertTrue(groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getMember().isEmpty());
    assertEquals(3, groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
    assertEquals("Organization/payer-a", groupWithProfile(groups, PROVIDER_MATCH_PROFILE).getManagingEntity().getReference());
  }

  private void assertProfilesByName(Parameters result) {
    Map<String, String> profiles = Map.of(
        "MatchedMembers", PROVIDER_MATCH_PROFILE,
        "NonMatchedMembers", NO_MATCH_PROFILE,
        "ConsentConstrainedMembers", OPT_OUT_PROFILE);
    for (ParametersParameterComponent parameter : result.getParameter()) {
      assertTrue(parameter.getResource().getMeta().hasProfile(profiles.get(parameter.getName())), parameter.getName());
    }
  }

  private void assertTwoUnknownPersonsKeepOwnData(String patientId) throws Exception {
    Parameters request = fixture();
    request.getParameter().subList(0, 3).clear();
    request.addParameter(request.getParameter().get(0).copy());
    String[] families = {"Nobodyone", "Nobodytwo"};
    for (int i = 0; i < 2; i++) {
      Patient patient = (Patient) part(request.getParameter().get(i), "MemberPatient").getResource();
      patient.setId(patientId);
      patient.getNameFirstRep().setFamily(families[i]);
    }

    Group nonMatched = groupWithProfile(groupsOf(runJob(request)), NO_MATCH_PROFILE);
    assertEquals(2, nonMatched.getContained().size());
    for (int i = 0; i < 2; i++) {
      String ref = ((Reference) nonMatched.getMember().get(i).getEntity()
          .getExtensionByUrl("http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/base-ext-match-parameters")
          .getValue()).getReference();
      assertEquals(nonMatched.getMember().get(i).getEntity().getReference(), ref);
      Patient own = nonMatched.getContained().stream()
          .filter(c -> ref.substring(1).equals(c.getIdElement().getIdPart().replaceFirst("^#", "")))
          .map(Patient.class::cast).findFirst().orElseThrow();
      assertEquals(families[i], own.getNameFirstRep().getFamily());
    }
  }

  private Parameters seedOwnMember(String key, boolean withList, boolean excludedCharacteristic) throws Exception {
    return seedOwnMember(key, "payer-a", "payer-a", withList, excludedCharacteristic);
  }

  /** Stores Patient, Coverage and (optionally) a list Group under ids of this key; returns a one-member request for it. */
  private Parameters seedOwnMember(String key, String payerId, String listPayerId, boolean withList,
      boolean excludedCharacteristic) throws Exception {
    String patientId = "pmm-" + key + "-patient";
    Patient patient = new Patient();
    patient.setId(patientId);
    patient.addName().setFamily("Fam" + key);
    patient.setBirthDateElement(new org.hl7.fhir.r4.model.DateType("1990-05-05"));
    client.update().resource(patient).execute();

    Coverage coverage = new Coverage();
    coverage.setId("pmm-" + key + "-coverage");
    coverage.setStatus(Coverage.CoverageStatus.ACTIVE);
    coverage.addIdentifier().setSystem(MEMBER_ID_SYSTEM).setValue("PMM-" + key.toUpperCase() + "-1");
    coverage.setBeneficiary(new Reference("Patient/" + patientId));
    coverage.addPayor(new Reference("Organization/" + payerId));
    client.update().resource(coverage).execute();

    if (withList) {
      Group list = client.read().resource(Group.class).withId("treatment-relationship-member-1").execute();
      list.setId("pmm-" + key + "-list");
      list.getMeta().setVersionId(null).setLastUpdated(null);
      list.getCharacteristicFirstRep().setValue(new Reference("Patient/" + patientId)).setExclude(excludedCharacteristic);
      list.setManagingEntity(listPayerId == null ? null : new Reference("Organization/" + listPayerId));
      client.update().resource(list).execute();
    }

    Parameters request = singleMember();
    Patient submitted = (Patient) part(request.getParameter().get(0), "MemberPatient").getResource();
    submitted.getNameFirstRep().setFamily("Fam" + key);
    submitted.setBirthDateElement(new org.hl7.fhir.r4.model.DateType("1990-05-05"));
    coverageOf(request).setSubscriberId("PMM-" + key.toUpperCase() + "-1");
    setPayor(request, 0, new Reference("Organization/" + payerId));
    return request;
  }

  private void putConsent(String id, String key, ConsentProvisionType type, String start) {
    putConsent(id, key, type, start, new Reference("Organization/payer-a"));
  }

  private void putConsent(String id, String key, ConsentProvisionType type, String start, Reference organization) {
    client.update().resource(consent(id, key, type, start, organization)).execute();
  }

  private Consent consent(String id, String key, ConsentProvisionType type, String start, Reference organization) {
    Consent consent = new Consent();
    consent.setId(id);
    consent.setStatus(Consent.ConsentState.ACTIVE);
    consent.setScope(new org.hl7.fhir.r4.model.CodeableConcept().addCoding(
        new org.hl7.fhir.r4.model.Coding("http://terminology.hl7.org/CodeSystem/consentscope", "patient-privacy", null)));
    consent.addCategory().addCoding().setSystem(PURPOSE_CS).setCode("provider-access");
    consent.setPatient(new Reference("Patient/pmm-" + key + "-patient"));
    consent.addOrganization(organization);
    consent.getProvision().setType(type).getPeriod().setStartElement(new org.hl7.fhir.r4.model.DateTimeType(start));
    return consent;
  }

  private Parameters singleMember() throws Exception {
    Parameters request = fixture();
    request.getParameter().subList(1, 4).clear();
    return request;
  }

  private Parameters memberOfFixture(int index) throws Exception {
    Parameters request = fixture();
    request.setParameter(new ArrayList<>(List.of(request.getParameter().get(index))));
    return request;
  }

  private List<String> matchedMembers(Parameters request, String practitionerNpi, String organizationNpi) throws Exception {
    attestationOf(request).getPerformerFirstRep().getIdentifier().setValue(practitionerNpi);
    attestationOf(request).getOrganizationFirstRep().getIdentifier().setValue(organizationNpi);
    return groupWithProfile(groupsOf(runJob(request)), PROVIDER_MATCH_PROFILE).getMember().stream()
        .map(member -> member.getEntity().getReference()).toList();
  }

  private void setPayor(Parameters request, int index, Reference payor) {
    Coverage coverage = (Coverage) part(request.getParameter().get(index), "CoverageToMatch").getResource();
    coverage.setPayor(new ArrayList<>(List.of(payor)));
  }

  private Coverage coverageOf(Parameters request) {
    return (Coverage) part(request.getParameter().get(0), "CoverageToMatch").getResource();
  }

  private Consent attestationOf(Parameters request) {
    return (Consent) part(request.getParameter().get(0), "Consent").getResource();
  }

  private String outputUrl(String manifestJson, String type) throws Exception {
    List<String> urls = new ArrayList<>();
    String list = "OperationOutcome".equals(type) ? "error" : "output";
    for (JsonNode output : objectMapper.readTree(manifestJson).get(list)) {
      if (type.equals(output.get("type").asText())) {
        urls.add(output.get("url").asText());
      }
    }
    assertEquals(1, urls.size(), "outputs of type " + type);
    return urls.get(0);
  }

  private Parameters parametersOf(String manifestJson) throws Exception {
    List<String> lines = ndjsonOf(manifestJson, "Parameters").strip().lines().toList();
    assertEquals(1, lines.size());
    return (Parameters) ctx.newJsonParser().parseResource(lines.get(0));
  }

  private String ndjsonOf(String manifestJson) throws Exception {
    return ndjsonOf(manifestJson, "Group");
  }

  private String ndjsonOf(String manifestJson, String type) throws Exception {
    HttpGet get = new HttpGet(outputUrl(manifestJson, type));
    get.setHeader("Accept", "application/fhir+ndjson");
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(get)) {
      return EntityUtils.toString(response.getEntity(), StandardCharsets.UTF_8);
    }
  }

  private Parameters fixture() throws Exception {
    try (InputStream in = getClass().getResourceAsStream("/provider-member-match/request.json")) {
      return (Parameters) ctx.newJsonParser().parseResource(in);
    }
  }

  private ParametersParameterComponent part(ParametersParameterComponent bundle, String name) {
    return bundle.getPart().stream().filter(p -> name.equals(p.getName())).findFirst().orElseThrow();
  }

  private HttpPost kickoffPost(Parameters request) {
    HttpPost post = new HttpPost(serverBase + "/Group/$provider-member-match");
    post.setEntity(new StringEntity(ctx.newJsonParser().encodeResourceToString(request),
        ContentType.create("application/fhir+json", StandardCharsets.UTF_8)));
    post.setHeader("Prefer", "respond-async");
    return post;
  }

  private void assertKickoffStatus(Parameters request, int status, String bodyPart) throws Exception {
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(kickoffPost(request))) {
      assertEquals(status, response.getStatusLine().getStatusCode());
      String body = EntityUtils.toString(response.getEntity(), StandardCharsets.UTF_8);
      assertTrue(body.contains("OperationOutcome"));
      assertTrue(body.contains(bodyPart), body);
    }
  }

  private String kickoff(Parameters request) throws Exception {
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(kickoffPost(request))) {
      assertEquals(202, response.getStatusLine().getStatusCode());
      return response.getFirstHeader("Content-Location").getValue();
    }
  }

  private String runJob(Parameters request) throws Exception {
    String pollUrl = kickoff(request);
    waitForStatus(pollUrl, 200);
    return get(pollUrl);
  }

  private void waitForStatus(String url, int expected) {
    await().atMost(3, TimeUnit.MINUTES).pollInterval(1, TimeUnit.SECONDS).until(() -> {
      try {
        jobMaintenanceService.runActiveJobMaintenancePass();
      } catch (Exception e) {
        // a maintenance pass may already be running; polling continues
      }
      int status = getStatus(url, null);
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

  private int getStatus(String url, String accept) throws Exception {
    HttpGet get = new HttpGet(url);
    if (accept != null) {
      get.setHeader("Accept", accept);
    }
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(get)) {
      EntityUtils.consume(response.getEntity());
      return response.getStatusLine().getStatusCode();
    }
  }

  private int deleteStatus(String url) throws Exception {
    try (CloseableHttpClient http = HttpClients.createDefault();
        CloseableHttpResponse response = http.execute(new HttpDelete(url))) {
      EntityUtils.consume(response.getEntity());
      return response.getStatusLine().getStatusCode();
    }
  }

  private List<Group> groupsOf(String manifestJson) throws Exception {
    return ndjsonOf(manifestJson).strip().lines().map(l -> (Group) ctx.newJsonParser().parseResource(l)).toList();
  }

  private Group groupWithProfile(List<Group> groups, String profile) {
    return groups.stream()
        .filter(g -> g.getMeta().getProfile().stream().anyMatch(p -> profile.equals(p.getValue())))
        .findFirst()
        .orElseThrow(() -> new AssertionError("no Group with profile " + profile));
  }
}
