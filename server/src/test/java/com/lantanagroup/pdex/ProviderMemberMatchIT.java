package com.lantanagroup.pdex;

import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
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
import org.hl7.fhir.r4.model.Consent;
import org.hl7.fhir.r4.model.Coverage;
import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.Identifier;
import org.hl7.fhir.r4.model.Patient;
import org.hl7.fhir.r4.model.Reference;
import org.hl7.fhir.r4.model.OperationOutcome;
import org.hl7.fhir.r4.model.Parameters;
import org.hl7.fhir.r4.model.Parameters.ParametersParameterComponent;
import org.hl7.fhir.r4.model.Resource;
import org.hl7.fhir.r4.model.StringType;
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
  private static final String NO_MATCH_PROFILE = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-provider-member-no-match";
  private static final String MULTI_MATCH_PARAMETERS_PROFILE = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/provider-parameters-multi-member-match-bundle-out";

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
  void fixtureGivesTheGroupsTheParametersAndTheReasons() throws Exception {
    Parameters request = fixture();
    // The expression of a reason counts each parameter of the request, also one that is not a MemberBundle.
    request.getParameter().add(0, new ParametersParameterComponent().setName("note")
        .setValue(new StringType("not a MemberBundle")));
    String pollUrl = kickoff(request);
    assertTrue(pollUrl.startsWith(serverBase + "/$provider-member-match-poll-status?_jobId="), pollUrl);
    waitForStatus(pollUrl, 200);
    String text = get(pollUrl);

    JsonNode manifest = objectMapper.readTree(text);
    assertTrue(manifest.has("transactionTime") && manifest.has("requiresAccessToken"), text);
    assertTrue(manifest.get("request").asText().startsWith(serverBase + "/Group/$provider-member-match"));
    assertEquals(2, manifest.get("output").size(), text);
    assertEquals(1, manifest.get("error").size(), text);

    List<Group> groups = groupsOf(text);
    assertEquals(List.of(PROVIDER_MATCH_PROFILE, NO_MATCH_PROFILE, OPT_OUT_PROFILE),
        groups.stream().map(g -> g.getMeta().getProfile().get(0).getValue()).toList());
    assertEquals(List.of("match", "nomatch", "consentconstraint"),
        groups.stream().map(g -> g.getCode().getCodingFirstRep().getCode()).toList());
    for (Group group : groups) {
      assertEquals("Organization/payer-a", group.getManagingEntity().getReference());
      assertEquals(200, getStatus(serverBase + "/Group/" + group.getIdElement().getIdPart(), null));
    }

    Group matched = groups.get(0);
    assertEquals(List.of("Patient/member-1"), memberReferences(matched));
    assertEquals("1999900024", matched.getIdentifierFirstRep().getValue());
    assertEquals("1999900024", matched.getCharacteristicFirstRep().getValueReference().getIdentifier().getValue());

    Group nonMatched = groups.get(1);
    assertEquals(nonMatched.getContained().stream()
        .map(c -> "#" + c.getIdElement().getIdPart().replaceFirst("^#", "")).toList(), memberReferences(nonMatched));
    assertEquals(fixture().getParameter().subList(2, 4).stream().map(b -> familyOf(part(b, "MemberPatient").getResource())).toList(),
        nonMatched.getContained().stream().map(ProviderMemberMatchIT::familyOf).toList());

    Group optOut = groups.get(2);
    assertNamesTheMemberWithNoConsentDetail(optOut);
    assertFalse(encode(optOut).contains("Consent/") || encode(optOut).contains("provider-optout"), encode(optOut));
    for (Group other : List.of(matched, nonMatched)) {
      assertFalse(encode(other).contains("Patient/member-2"));
    }

    Parameters result = parametersOf(text);
    assertTrue(result.getMeta().hasProfile(MULTI_MATCH_PARAMETERS_PROFILE));
    assertEquals(List.of("MatchedMembers", "NonMatchedMembers", "ConsentConstrainedMembers"),
        result.getParameter().stream().map(ParametersParameterComponent::getName).toList());
    assertEquals(groups.stream().map(this::encode).toList(),
        result.getParameter().stream().map(p -> encode(p.getResource())).toList());

    List<OperationOutcome.OperationOutcomeIssueComponent> reasons = reasonsOf(text);
    assertEquals(List.of(OperationOutcome.IssueType.BUSINESSRULE, OperationOutcome.IssueType.NOTFOUND),
        reasons.stream().map(OperationOutcome.OperationOutcomeIssueComponent::getCode).toList());
    assertEquals(List.of("MemberBundle 3 (member id LHP-427905): no NPI in common with the treatment relationship list",
        "MemberBundle 4 (member id LHP-999001): no active Coverage with this member id for the payer"),
        reasons.stream().map(OperationOutcome.OperationOutcomeIssueComponent::getDiagnostics).toList());
    assertEquals(List.of("Parameters.parameter[3]", "Parameters.parameter[4]"), reasonExpressions(text));
    assertTrue(reasons.stream().allMatch(r -> r.getSeverity() == OperationOutcome.IssueSeverity.INFORMATION), text);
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
  void eachKickOffErrorAnswers400() throws Exception {
    assertKickoffStatus(new Parameters(), 400, "MemberBundle");
    assertKickoffStatus(new Patient(), 400, "MemberBundle");

    Parameters noConsent = fixture();
    noConsent.getParameter().get(0).getPart().removeIf(p -> p.getName().equals("Consent"));
    assertKickoffStatus(noConsent, 400, "Consent");
    Parameters wrongType = fixture();
    part(wrongType.getParameter().get(0), "MemberPatient").setResource(new Coverage());
    assertKickoffStatus(wrongType, 400, "MemberPatient");

    Parameters emptyPayor = singleMember();
    setPayor(emptyPayor, 0, new Reference());
    assertKickoffStatus(emptyPayor, 400, "MemberBundle[1] part 'CoverageToMatch' has no payor");
    Parameters secondWithoutPayor = fixture();
    coverageOf(secondWithoutPayor, 1).getPayor().clear();
    assertKickoffStatus(secondWithoutPayor, 400, "MemberBundle[2] part 'CoverageToMatch' has no payor");

    assertEquals(400, getStatus(serverBase + "/$provider-member-match-poll-status", null));
    assertEquals(400, getStatus(serverBase + "/$provider-member-match-poll-status?_jobId=", null));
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
  void deleteRightAfterKickOffGives202Then404() throws Exception {
    String pollUrl = kickoff(fixture());
    assertEquals(202, deleteStatus(pollUrl));
    assertEquals(404, getStatus(pollUrl, null));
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
  void eitherNpiMatchesOnlyTheMembersOfItsOwnTreatmentRelationship() throws Exception {
    // 1999900098 and 1999900099 are in no list, so the other NPI alone gives the first two matches.
    Parameters request = new Parameters();
    request.addParameter(attestedMember(0, "1999900032", "1999900098"));
    request.addParameter(attestedMember(2, "1999900099", "1999900040"));
    request.addParameter(attestedMember(0, "1999900057", "1999900040"));
    request.addParameter(attestedMember(2, "1999900032", "1999900024"));
    setPayor(request, 1, new Reference(serverBase + "/Organization/payer-a"));

    String manifest = runJob(request);
    assertEquals(List.of("Patient/member-1", "Patient/member-3"),
        memberReferences(groupWithProfile(groupsOf(manifest), PROVIDER_MATCH_PROFILE)));
    assertEquals(List.of("Parameters.parameter[2]", "Parameters.parameter[3]"), reasonExpressions(manifest));
  }

  @Test
  void firstPayorThatNamesAPayerSetsThePayerOfTheRequest() throws Exception {
    Reference payerC = new Reference(serverBase + "/Organization/payer-c");
    Parameters request = singleMember();
    for (int i = 0; i < 3; i++) {
      request.addParameter(request.getParameter().get(0).copy());
    }
    setPayor(request, 0, new Reference().setDisplay("Lakeshore Health Plan"));
    // CV-771408 is the member id of member-1 at payer-c. The other bundles keep the member id at payer-a.
    setPayor(request, 1, payerC);
    coverageOf(request, 1).setSubscriberId("CV-771408");
    setPayor(request, 2, payerC);

    String manifest = runJob(request);
    Group matched = groupWithProfile(groupsOf(manifest), PROVIDER_MATCH_PROFILE);
    assertEquals("Organization/payer-c", matched.getManagingEntity().getReference());
    assertEquals(List.of("Patient/member-1"), memberReferences(matched));
    assertEquals(List.of("Parameters.parameter[0]", "Parameters.parameter[2]", "Parameters.parameter[3]"),
        reasonExpressions(manifest));
  }

  @Test
  void formsThatNameNoPayerAreNonMatched() throws Exception {
    Identifier npiOfPayerA = new Identifier().setSystem(NPI_SYSTEM).setValue("1999900016");
    List<Reference> forms = List.of(
        new Reference("Organization/provider-a"),
        new Reference("Organization/no-such-organization"),
        new Reference("https://example.org/fhir/Organization/payer-a"),
        new Reference(serverBase + "2/Organization/payer-a"),
        new Reference().setDisplay("Lakeshore Health Plan"),
        new Reference().setIdentifier(new Identifier().setValue("1999900016")),
        new Reference().setIdentifier(new Identifier().setSystem(NPI_SYSTEM)),
        new Reference().setIdentifier(new Identifier().setSystem(NPI_SYSTEM).setValue("0000000000")),
        new Reference("Organization/provider-a").setIdentifier(npiOfPayerA));
    Parameters request = new Parameters();
    for (int i = 0; i < forms.size(); i++) {
      request.addParameter(singleMember().getParameterFirstRep());
      setPayor(request, i, forms.get(i));
    }
    List<Group> groups = groupsOf(runJob(request));
    Group matched = groupWithProfile(groups, PROVIDER_MATCH_PROFILE);
    assertTrue(matched.getMember().isEmpty());
    assertEquals(forms.size(), groupWithProfile(groups, NO_MATCH_PROFILE).getMember().size());
    // The Groups name the first payor as sent, but never as a reference to an Organization that is not a payer.
    assertNull(matched.getManagingEntity().getReference());
    assertEquals("Organization/provider-a", matched.getManagingEntity().getDisplay());

    Parameters unknownNpi = singleMember();
    setPayor(unknownNpi, 0, new Reference().setDisplay("Previous Health Plan")
        .setIdentifier(new Identifier().setSystem(NPI_SYSTEM).setValue("9876543210")));
    for (Group group : groupsOf(runJob(unknownNpi))) {
      assertNull(group.getManagingEntity().getReference());
      assertEquals("Previous Health Plan", group.getManagingEntity().getDisplay());
      assertEquals("9876543210", group.getManagingEntity().getIdentifier().getValue());
    }
  }

  private static void assertNamesTheMemberWithNoConsentDetail(Group optOut) {
    assertTrue(optOut.getActive());
    assertEquals(1, optOut.getQuantity());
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
    assertEquals(List.of("Patient/member-2"), memberReferences(optOut));
    Reference entity = optOut.getMemberFirstRep().getEntity();
    assertTrue(entity.getExtension().isEmpty());
    assertFalse(entity.hasIdentifier());
    assertFalse(entity.hasDisplay());
  }

  /** Returns a MemberBundle of the fixture with an attestation that names these two NPIs. */
  private ParametersParameterComponent attestedMember(int index, String practitionerNpi, String organizationNpi)
      throws Exception {
    ParametersParameterComponent bundle = fixture().getParameter().get(index);
    Consent attestation = (Consent) part(bundle, "Consent").getResource();
    attestation.getPerformerFirstRep().getIdentifier().setValue(practitionerNpi);
    attestation.getOrganizationFirstRep().getIdentifier().setValue(organizationNpi);
    return bundle;
  }

  private Parameters singleMember() throws Exception {
    Parameters request = fixture();
    request.getParameter().subList(1, 4).clear();
    return request;
  }

  private void setPayor(Parameters request, int index, Reference payor) {
    coverageOf(request, index).setPayor(new ArrayList<>(List.of(payor)));
  }

  private Coverage coverageOf(Parameters request, int index) {
    return (Coverage) part(request.getParameter().get(index), "CoverageToMatch").getResource();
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

  private HttpPost kickoffPost(Resource request) {
    HttpPost post = new HttpPost(serverBase + "/Group/$provider-member-match");
    post.setEntity(new StringEntity(encode(request),
        ContentType.create("application/fhir+json", StandardCharsets.UTF_8)));
    post.setHeader("Prefer", "respond-async");
    return post;
  }

  private void assertKickoffStatus(Resource request, int status, String bodyPart) throws Exception {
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

  private List<OperationOutcome.OperationOutcomeIssueComponent> reasonsOf(String manifestJson) throws Exception {
    return ndjsonOf(manifestJson, "OperationOutcome").strip().lines()
        .map(line -> ((OperationOutcome) ctx.newJsonParser().parseResource(line)).getIssueFirstRep()).toList();
  }

  /** Names the MemberBundles that did not match, so a job of several bundles can tell them apart. */
  private List<String> reasonExpressions(String manifestJson) throws Exception {
    return reasonsOf(manifestJson).stream().map(r -> r.getExpression().get(0).getValue()).toList();
  }

  private static List<String> memberReferences(Group group) {
    return group.getMember().stream().map(m -> m.getEntity().getReference()).toList();
  }

  private static String familyOf(Resource patient) {
    return ((Patient) patient).getNameFirstRep().getFamily();
  }

  private String encode(Resource resource) {
    return ctx.newJsonParser().encodeResourceToString(resource);
  }

  private Group groupWithProfile(List<Group> groups, String profile) {
    return groups.stream()
        .filter(g -> g.getMeta().getProfile().stream().anyMatch(p -> profile.equals(p.getValue())))
        .findFirst()
        .orElseThrow(() -> new AssertionError("no Group with profile " + profile));
  }
}
