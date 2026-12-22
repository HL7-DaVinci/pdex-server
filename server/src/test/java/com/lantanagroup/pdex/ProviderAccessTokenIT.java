package com.lantanagroup.pdex;

import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

import org.hl7.fhir.r4.model.Binary;
import org.hl7.fhir.r4.model.CanonicalType;
import org.hl7.fhir.r4.model.CodeType;
import org.hl7.fhir.r4.model.Coding;
import org.hl7.fhir.r4.model.Consent;
import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.Identifier;
import org.hl7.fhir.r4.model.Parameters;
import org.hl7.fhir.r4.model.Provenance;
import org.hl7.fhir.r4.model.Reference;
import org.hl7.fhir.r4.model.Resource;
import org.hl7.fhir.r4.model.StringType;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.lantanagroup.pdex.auth.TestIssuer;
import com.nimbusds.jwt.JWTClaimsSet;

import ca.uhn.fhir.batch2.api.IJobMaintenanceService;
import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.starter.Application;

/**
 * Provider Access with tokens: the owner of result Groups, jobs and result files, and the type limit of the scopes.
 * The server runs with the token check and the scope check on, and with the seed data. The tests share one database,
 * so each test uses its own organization_id values.
 */
@ExtendWith(OutputCaptureExtension.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, classes = {Application.class}, properties = {
    "spring.datasource.url=jdbc:h2:mem:dbr4-provider-access-token",
    "hapi.fhir.fhir_version=r4",
    "hapi.fhir.cr.enabled=false",
    "hapi.fhir.cdshooks.enabled=false",
    "hapi.fhir.server_address=",
    "hapi.fhir.custom-bean-packages=com.lantanagroup.pdex",
    "app.auth.enabled=true",
    "app.auth.scopes.enabled=true",
    "app.auth.bypass-header=" + ProviderAccessTokenIT.BYPASS_HEADER
})
class ProviderAccessTokenIT {

  static final String BYPASS_HEADER = "X-Bypass-Auth";
  private static final String OWNER_SYSTEM = "urn:ietf:rfc:3986";
  private static final String OWNER_LABEL = "http://example.org/pdex-server/CodeSystem/result-file-owner";
  private static final String TYPE_LABEL = "http://example.org/pdex-server/CodeSystem/result-file-type";
  private static final String MATCH_PROFILE =
      "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-provider-member-match";
  private static final String LIST_PROFILE =
      "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-treatment-relationship";
  private static final String NPI_SYSTEM = "http://hl7.org/fhir/sid/us-npi";
  private static final String SNAPSHOT = "hl7.fhir.us.davinci-pdex#provider-snapshot";
  private static final String ALL = "system/*.rs";
  private static final ObjectMapper JSON = new ObjectMapper();
  private static final HttpClient HTTP = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
  private static final TestIssuer ISSUER = new TestIssuer();
  private static final FhirContext CTX = FhirContext.forR4Cached();
  /** A request with this caller has no claims: it sends the bypass header. */
  private static final Caller NO_CLAIMS = new Caller(null);

  @LocalServerPort
  private int port;

  @Autowired
  private IJobMaintenanceService jobMaintenanceService;

  @DynamicPropertySource
  static void issuer(DynamicPropertyRegistry registry) {
    registry.add("app.auth.issuer", ISSUER::url);
    registry.add("app.auth.jwks-uri", () -> ISSUER.url() + "/jwks");
  }

  @AfterAll
  static void stopIssuer() {
    ISSUER.stop();
  }

  @Test
  void secondOrganizationGetsNothingOfTheFirst(CapturedOutput output) throws Exception {
    Caller a = provider("urn:test:ab-a", ALL);
    Caller b = provider("urn:test:ab-b", ALL);
    Match match = match(a, 1);
    assertTrue(output.getOut().contains("member bundle(s) by organization_id urn:test:ab-a client_id it-client"),
        "match kick-off log line");
    String group = match.matchedGroup();
    Job export = export(a, group, snapshot());
    assertTrue(output.getOut().contains("with export type " + SNAPSHOT + " by organization_id urn:test:ab-a client_id it-client"),
        "export kick-off log line");

    expect(200, a, "GET", "Group/" + group, null);
    expect(403, b, "GET", "Group/" + group, null);
    expect(403, b, "GET", "Group/" + group + "/_history/1", null);
    expect(403, b, "GET", "Group/" + group + "/_history", null);
    assertEquals(List.of(), ids(expect(200, b, "GET", "Group?_id=" + group, null)));
    assertEquals(List.of("Group/" + group), ids(expect(200, a, "GET", "Group?_id=" + group, null)));

    expect(403, b, "POST", "Group/" + group + "/$davinci-data-export", encode(snapshot()));
    expect(404, b, "GET", match.pollUrl(), null);
    expect(404, b, "DELETE", match.pollUrl(), null);
    expect(200, a, "GET", match.pollUrl(), null);
    expect(404, b, "GET", export.pollUrl(), null);
    expect(404, b, "DELETE", export.pollUrl(), null);
    expect(200, a, "GET", export.pollUrl(), null);

    String file = export.files().get("Patient");
    expect(200, a, "GET", file, null);
    expect(403, b, "GET", file, null);
    expect(403, b, "GET", file + "/_history/1", null);
    expect(403, b, "GET", file + "/_history", null);
    expect(403, b, "GET", match.files().get("Group"), null);
    expect(403, provider("urn:test:ab-b", "system/Group.rs"), "GET", file, null);

    expect(202, a, "DELETE", export.pollUrl(), null);
    expect(404, a, "GET", export.pollUrl(), null);
  }

  @Test
  void groupSearchPagesHoldOnlyTheGroupsOfTheOrganization() throws Exception {
    Caller a = provider("urn:test:pages-a", ALL);
    Caller b = provider("urn:test:pages-b", ALL);
    Set<String> groupsOfA = new HashSet<>(groupsOf(match(a, 4)));
    groupsOfA.addAll(groupsOf(match(a, 1)));
    Set<String> groupsOfB = new HashSet<>(groupsOf(match(b, 4)));
    assertTrue(groupsOfA.size() >= 2, groupsOfA.toString());

    List<String> found = new ArrayList<>();
    int pages = 0;
    String url = "Group?_count=1";
    while (url != null) {
      JsonNode page = JSON.readTree(expect(200, a, "GET", url, null).body());
      pages++;
      for (JsonNode entry : page.path("entry")) {
        found.add(entry.at("/resource/id").asText());
      }
      url = next(page);
    }
    assertTrue(pages >= groupsOfA.size(), "pages: " + pages);
    assertEquals(groupsOfA, new HashSet<>(found));
    assertTrue(found.stream().noneMatch(groupsOfB::contains));
  }

  @Test
  void payerSearchHoldsOnlyItsOwnLists() throws Exception {
    String lists = "Group?_profile=" + LIST_PROFILE;
    Set<String> listsOfA = new HashSet<>(ids(expect(200, NO_CLAIMS, "GET",
        lists + "&managing-entity=Organization/payer-a", null)));
    Set<String> listsOfC = new HashSet<>(ids(expect(200, NO_CLAIMS, "GET",
        lists + "&managing-entity=Organization/payer-c", null)));
    assertTrue(listsOfA.size() >= 2 && !listsOfC.isEmpty(), listsOfA + " " + listsOfC);
    String matched = "Group/" + match(provider("urn:test:payer-search", ALL), 1).matchedGroup();
    Caller payer = provider(npiForm("payer-a"), "system/Group.rs");

    List<String> found = new ArrayList<>();
    int pages = 0;
    for (String url = lists + "&_count=1"; url != null; pages++) {
      JsonNode page = JSON.readTree(expect(200, payer, "GET", url, null).body());
      found.addAll(ids(page));
      url = next(page);
    }
    assertEquals(listsOfA, new HashSet<>(found));
    assertTrue(pages >= listsOfA.size(), "pages: " + pages);
    assertEquals(listsOfA, new HashSet<>(ids(expect(200, payer, "GET",
        lists + "&managing-entity=Organization/payer-a", null))));
    assertEquals(List.of(), ids(expect(200, payer, "GET", lists + "&managing-entity=Organization/payer-c", null)));
    assertEquals(List.of(), ids(expect(200, provider(npiForm("provider-a"), "system/Group.rs"), "GET", lists, null)));

    // Each result Group names the payer in managingEntity, so a search that also asks for another profile must keep the
    // owner identifier.
    assertTrue(ids(expect(200, NO_CLAIMS, "GET", lists + "," + MATCH_PROFILE
        + "&_count=200&managing-entity:Organization.identifier=" + NPI_SYSTEM + "%7C" + npi("payer-a"), null))
        .contains(matched));
    for (String search : List.of(lists + "," + MATCH_PROFILE, lists + "&_profile=" + MATCH_PROFILE,
        "Group?_profile:below=" + LIST_PROFILE, lists + "&_profile:below=" + MATCH_PROFILE, "Group?_profile=",
        lists + "&_profile=", "Group?_profile=" + MATCH_PROFILE, "Group")) {
      assertEquals(List.of(), ids(expect(200, payer, "GET", search, null)), search);
    }
  }

  @Test
  void narrowScopeGetsGroupPatientAndOnlyTheTransmitter() throws Exception {
    Caller narrow = provider("urn:test:narrow", "system/Group.rs system/Patient.rs");
    Match match = match(narrow, 1);
    String group = match.matchedGroup();
    Job export = export(narrow, group, snapshot());

    assertEquals(Set.of("Group", "Patient", "Provenance"), export.files().keySet());
    assertEquals(0, export.manifest().get("error").size(), export.manifest().toString());
    List<Resource> provenances = resourcesOf(narrow, export.files().get("Provenance"));
    assertEquals(1, provenances.size());
    assertFalse(((Provenance) provenances.get(0)).getMeta().hasVersionId(), "only the Transmitter record");
    assertEquals("Group/" + group, "Group/" + resourcesOf(narrow, export.files().get("Group")).get(0).getIdElement().getIdPart());

    Binary patientFile = binary(export.files().get("Patient"));
    assertEquals("urn:test:narrow", label(patientFile, OWNER_LABEL));
    assertEquals("Patient", label(patientFile, TYPE_LABEL));
    assertEquals(null, label(binary(export.files().get("Provenance")), TYPE_LABEL));

    expect(403, narrow, "POST", "Group/" + group + "/$davinci-data-export",
        encode(snapshot().addParameter("_type", new StringType("Patient,Condition"))));
    expect(403, narrow, "POST", "Group/" + group + "/$davinci-data-export",
        encode(snapshot().addParameter("_typeFilter", new StringType("Condition?code=x"))));
    Caller noType = provider("urn:test:narrow", "system/Group.s");
    expect(403, noType, "POST", "Group/" + group + "/$davinci-data-export", encode(snapshot()));
    expect(403, noType, "POST", "Group/$provider-member-match", matchRequest(1, null));

    expect(403, provider("urn:test:narrow", "user/Group.r system/Patient.r"), "POST",
        "Group/" + group + "/$davinci-data-export", encode(snapshot()));
    String patientFileUrl = export.files().get("Patient");
    String patientFileId = patientFileUrl.substring(patientFileUrl.indexOf("Binary/") + "Binary/".length());
    expect(403, provider("urn:test:narrow", "system/Group.rs system/Binary.s"), "GET", "Binary?_id=" + patientFileId,
        null);

    Caller second = provider("urn:test:narrow", "system/Group.rs system/Binary.rs");
    HttpResponse<String> status = expect(403, second, "GET", export.pollUrl(), null);
    assertEquals(Optional.of("Bearer error=\"insufficient_scope\""), status.headers().firstValue("WWW-Authenticate"));
    expect(403, second, "GET", export.files().get("Patient"), null);
    expect(200, second, "GET", export.files().get("Group"), null);
    expect(200, second, "GET", export.files().get("Provenance"), null);
  }

  @Test
  void groupScopeReadsBothFilesOfItsMatch() throws Exception {
    Caller groupOnly = provider("urn:test:group-only", "system/Group.rs");
    Match match = match(groupOnly, 1);
    assertEquals(Set.of("Group", "Parameters"), match.files().keySet());
    for (String file : match.files().values()) {
      expect(200, groupOnly, "GET", file, null);
    }
    String group = "Group/" + match.matchedGroup();
    expect(200, groupOnly, "GET", group, null);
    expect(200, groupOnly, "GET", group + "/_history", null);
    assertEquals(List.of(group), ids(expect(200, groupOnly, "GET", "Group?_id=" + match.matchedGroup(), null)));
    Binary parameters = binary(match.files().get("Parameters"));
    assertEquals("urn:test:group-only", label(parameters, OWNER_LABEL));
    assertEquals("Group", label(parameters, TYPE_LABEL));
  }

  @Test
  void groupScopeReadsTheStatusAndTheReasonsOfItsMatch() throws Exception {
    Caller groupOnly = provider("urn:test:group-reasons", "system/Group.rs");
    Job job = run(groupOnly, expect(202, groupOnly, "POST", "Group/$provider-member-match", matchRequest(4, null)));
    JsonNode error = job.manifest().get("error");
    assertEquals(1, error.size(), job.manifest().toString());
    assertEquals("OperationOutcome", error.get(0).get("type").asText());
    String file = error.get(0).get("url").asText();
    expect(200, groupOnly, "GET", file, null);
    Binary reasons = binary(file);
    assertEquals("urn:test:group-reasons", label(reasons, OWNER_LABEL));
    assertEquals("Group", label(reasons, TYPE_LABEL));
    expect(403, provider("urn:test:other-reasons", "system/Group.rs"), "GET", file, null);
  }

  @Test
  void organizationIdMustBeAUsableValue() throws Exception {
    String group = match(provider("urn:test:forms", ALL), 1).matchedGroup();
    Caller none = new Caller(claims(null, ALL));
    expect(403, none, "POST", "Group/$provider-member-match", matchRequest(1, null));
    expect(403, none, "GET", "Group/" + group, null);
    expect(403, none, "GET", "Group?_id=" + group, null);
    expect(403, provider("urn:test:" + "x".repeat(192), ALL), "POST", "Group/$provider-member-match",
        matchRequest(1, null));

    Caller comma = provider("urn:test:a,b|c\\d", ALL);
    Match commaMatch = match(comma, 1);
    String commaGroup = commaMatch.matchedGroup();
    assertEquals(List.of("Group/" + commaGroup), ids(expect(200, comma, "GET", "Group?_id=" + commaGroup, null)));
    assertEquals(groupsOf(commaMatch).stream().map(id -> "Group/" + id).collect(Collectors.toSet()),
        new HashSet<>(ids(expect(200, comma, "GET", "Group", null))));
    expect(200, comma, "GET", "Group/" + commaGroup, null);
    expect(403, provider("urn:test:a", ALL), "GET", "Group/" + commaGroup, null);
  }

  @Test
  void patientTokenCannotReadOrChangeAResultGroup() throws Exception {
    Match match = match(provider("urn:test:patient", ALL), 1);
    String group = match.matchedGroup();
    Group stored = (Group) CTX.newJsonParser().parseResource(read(NO_CLAIMS, "Group/" + group));
    assertTrue(stored.getMember().stream().anyMatch(m -> "Patient/member-1".equals(m.getEntity().getReference())),
        "member-1 is in the Group, so only the Provider Access rule can refuse the read");
    Caller patient = new Caller(patientClaims("member-1", "patient/*.cruds"));
    expect(403, patient, "GET", "Group/" + group, null);
    expect(403, patient, "PUT", "Group/" + group, read(NO_CLAIMS, "Group/" + group));
    expect(403, new Caller(patientClaims("member-1", "patient/Group.rs")), "GET", match.pollUrl(), null);
  }

  @Test
  void resultsCannotBeWrittenWithClaims() throws Exception {
    Caller writer = provider("urn:test:writer", "system/Group.cruds system/Binary.cruds");
    Match match = match(writer, 1);
    String group = "Group/" + match.matchedGroup();
    String stored = read(NO_CLAIMS, group);
    String file = match.files().get("Group");
    String fileId = file.substring(file.indexOf("Binary/"));

    expect(403, writer, "PUT", group, stored);
    // With no profile and no label in the request, only the check of the stored resource refuses the change.
    Group unprofiled = (Group) CTX.newJsonParser().parseResource(stored);
    unprofiled.getMeta().getProfile().clear();
    expect(403, writer, "PUT", group, CTX.newJsonParser().encodeResourceToString(unprofiled));
    Parameters patch = new Parameters();
    Parameters.ParametersParameterComponent operation = patch.addParameter().setName("operation");
    operation.addPart().setName("type").setValue(new CodeType("add"));
    operation.addPart().setName("path").setValue(new StringType("Group"));
    operation.addPart().setName("name").setValue(new StringType("name"));
    operation.addPart().setName("value").setValue(new StringType("patched"));
    expect(403, writer, "PATCH", group, encode(patch));
    expect(403, writer, "DELETE", group, null);
    Binary storedFile = (Binary) CTX.newJsonParser().parseResource(read(NO_CLAIMS, fileId));
    expect(403, writer, "PUT", fileId, CTX.newJsonParser().encodeResourceToString(storedFile));
    storedFile.getMeta().getSecurity().clear();
    expect(403, writer, "PUT", fileId, CTX.newJsonParser().encodeResourceToString(storedFile));
    expect(403, writer, "DELETE", fileId, null);
    Group resultGroup = new Group().setType(Group.GroupType.PERSON).setActual(true);
    resultGroup.getMeta().addProfile(MATCH_PROFILE);
    expect(403, writer, "POST", "Group", CTX.newJsonParser().encodeResourceToString(resultGroup));
    Binary labeled = new Binary().setContentType("text/plain");
    labeled.getMeta().addSecurity(new Coding(OWNER_LABEL, "urn:test:writer", null));
    expect(403, writer, "POST", "Binary", CTX.newJsonParser().encodeResourceToString(labeled));

    Group plain = new Group().setType(Group.GroupType.PERSON).setActual(true);
    String plainId = "Group/" + create(CTX.newJsonParser().encodeResourceToString(plain));
    expect(200, writer, "PUT", plainId, CTX.newJsonParser().encodeResourceToString(plain.setId(plainId)));
    plain.getMeta().addProfile(MATCH_PROFILE);
    expect(403, writer, "PUT", plainId, CTX.newJsonParser().encodeResourceToString(plain));

    // The check of the request refuses the whole batch for a write entry that the rules refuse.
    expect(403, writer, "POST", "", batchPut(group, stored));
    plain.getMeta().getProfile().clear();
    expect(200, writer, "POST", "", batchPut(plainId, CTX.newJsonParser().encodeResourceToString(plain)));
    assertEquals("1", JSON.readTree(read(NO_CLAIMS, group)).at("/meta/versionId").asText());
    expect(200, writer, "GET", group, null);
  }

  @Test
  void resultsMadeWithNoClaimsAreClosedToClaims() throws Exception {
    Match match = match(NO_CLAIMS, 1);
    Caller a = provider("urn:test:no-owner", ALL);
    expect(403, a, "GET", "Group/" + match.matchedGroup(), null);
    // A file with no owner label follows the scope rule.
    expect(403, provider("urn:test:no-owner", "system/Group.rs"), "GET", match.files().get("Group"), null);
    expect(200, a, "GET", match.files().get("Group"), null);
    expect(404, a, "GET", match.pollUrl(), null);
    expect(404, a, "DELETE", match.pollUrl(), null);
  }

  @Test
  void attestationIdentifierDoesNotMakeAnOwner() throws Exception {
    Caller a = provider("urn:test:attest-a", ALL);
    Caller b = provider("urn:test:attest-b", ALL);
    String group = match(a, 1, "urn:test:attest-b").matchedGroup();
    expect(403, b, "GET", "Group/" + group, null);
    assertEquals(List.of(), ids(expect(200, b, "GET", "Group?_id=" + group, null)));
    Group stored = (Group) CTX.newJsonParser().parseResource(read(NO_CLAIMS, "Group/" + group));
    assertTrue(stored.getIdentifier().stream()
        .noneMatch(i -> OWNER_SYSTEM.equals(i.getSystem()) && "urn:test:attest-b".equals(i.getValue())));
  }

  @Test
  void requestsWithNoClaimsAreNotLimited() throws Exception {
    Match match = match(provider("urn:test:open", ALL), 1);
    String group = match.matchedGroup();
    expect(200, NO_CLAIMS, "GET", "Group/" + group, null);
    expect(200, NO_CLAIMS, "GET", match.pollUrl(), null);
    expect(200, NO_CLAIMS, "GET", match.files().get("Group"), null);
    assertEquals(List.of("Group/" + group), ids(expect(200, NO_CLAIMS, "GET", "Group?_id=" + group, null)));
    Job export = export(NO_CLAIMS, group, snapshot());
    for (String file : export.files().values()) {
      expect(200, NO_CLAIMS, "GET", file, null);
    }
  }

  /**
   * Records the paging limit: a later page needs no token, so a search that brings a result Group of another
   * organization on a later page shows it. The first page with that Group is refused.
   */
  @Test
  void laterPageOfARevincludeShowsAResultGroupOfAnotherOrganization() throws Exception {
    put("Patient/o4-a", "{\"resourceType\":\"Patient\",\"id\":\"o4-a\"}");
    put("Patient/o4-b", "{\"resourceType\":\"Patient\",\"id\":\"o4-b\"}");
    Group other = new Group().setType(Group.GroupType.PERSON).setActual(true);
    other.getMeta().addProfile(MATCH_PROFILE);
    other.addIdentifier(new Identifier().setSystem(OWNER_SYSTEM).setValue("urn:test:o4-b"));
    other.addMember().setEntity(new Reference("Patient/o4-b"));
    String otherGroup = create(CTX.newJsonParser().encodeResourceToString(other));
    Caller a = provider("urn:test:o4-a", "system/Patient.rs system/Group.rs");

    expect(403, a, "GET", "Patient?_id=o4-b&_revinclude=Group:member", null);
    JsonNode first = JSON.readTree(expect(200, a, "GET",
        "Patient?_id=o4-a,o4-b&_revinclude=Group:member&_count=1&_sort=_id", null).body());
    assertEquals(List.of("Patient/o4-a"), ids(first));
    HttpResponse<String> later = send(a, "GET", next(first), null);
    assertEquals(200, later.statusCode(), later.body());
    assertTrue(ids(JSON.readTree(later.body())).contains("Group/" + otherGroup), later.body());
  }

  private static String batchPut(String url, String resource) {
    return "{\"resourceType\":\"Bundle\",\"type\":\"batch\",\"entry\":[{\"resource\":" + resource
        + ",\"request\":{\"method\":\"PUT\",\"url\":\"" + url + "\"}}]}";
  }

  // Callers and tokens

  private record Caller(Map<String, Object> claims) {
  }

  private static Caller provider(String organizationId, String scope) {
    return new Caller(claims(organizationId, scope));
  }

  /** The organization_id of a token for a seed Organization. */
  private String npiForm(String organization) throws Exception {
    return "urn:oid:2.16.840.1.113883.4.6#" + npi(organization);
  }

  private String npi(String organization) throws Exception {
    return JSON.readTree(read(NO_CLAIMS, "Organization/" + organization)).at("/identifier/0/value").asText();
  }

  private static Map<String, Object> claims(String organizationId, String scope) {
    Map<String, Object> claims = new LinkedHashMap<>();
    claims.put("scope", scope);
    claims.put("client_id", "it-client");
    if (organizationId != null) {
      claims.put("organization_id", organizationId);
    }
    return claims;
  }

  private static Map<String, Object> patientClaims(String patient, String scope) {
    Map<String, Object> claims = new HashMap<>();
    claims.put("scope", scope);
    claims.put("patient", patient);
    return claims;
  }

  /** Signs a new token for each request, because a token of the test issuer is valid for 5 minutes. */
  private static HttpRequest.Builder authorize(HttpRequest.Builder request, Caller caller) throws Exception {
    if (caller.claims() == null) {
      return request.header(BYPASS_HEADER, "1");
    }
    JWTClaimsSet.Builder claims = new JWTClaimsSet.Builder().subject("it-client");
    caller.claims().forEach(claims::claim);
    return request.header("Authorization", "Bearer " + ISSUER.sign(claims));
  }

  // Requests

  private HttpResponse<String> send(Caller caller, String method, String path, String body) throws Exception {
    String url = path.startsWith("http") ? path : "http://localhost:" + port + "/fhir/" + path;
    HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(url))
        .header("Accept", url.contains("/Binary/") && !url.contains("/_history") ? "application/fhir+ndjson"
            : "application/fhir+json")
        .header("Cache-Control", "no-cache");
    if (body == null) {
      request.method(method, BodyPublishers.noBody());
    } else {
      request.header("Content-Type", "application/fhir+json").method(method, BodyPublishers.ofString(body));
      if (path.contains("$")) {
        request.header("Prefer", "respond-async");
      }
    }
    return HTTP.send(authorize(request, caller).build(), BodyHandlers.ofString());
  }

  private HttpResponse<String> expect(int status, Caller caller, String method, String path, String body)
      throws Exception {
    HttpResponse<String> response = send(caller, method, path, body);
    assertEquals(status, response.statusCode(), method + " " + path + ": " + response.body());
    return response;
  }

  /** Reads a resource as FHIR JSON. */
  private String read(Caller caller, String path) throws Exception {
    String url = "http://localhost:" + port + "/fhir/" + path;
    HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(url)).header("Accept", "application/fhir+json")
        .header("Cache-Control", "no-cache").GET();
    HttpResponse<String> response = HTTP.send(authorize(request, caller).build(), BodyHandlers.ofString());
    assertEquals(200, response.statusCode(), path + ": " + response.body());
    return response.body();
  }

  private Binary binary(String fileUrl) throws Exception {
    return (Binary) CTX.newJsonParser().parseResource(read(NO_CLAIMS, fileUrl.substring(fileUrl.indexOf("Binary/"))));
  }

  private String create(String body) throws Exception {
    String type = JSON.readTree(body).get("resourceType").asText();
    return JSON.readTree(expect(201, NO_CLAIMS, "POST", type, body).body()).get("id").asText();
  }

  private void put(String path, String body) throws Exception {
    int status = send(NO_CLAIMS, "PUT", path, body).statusCode();
    assertTrue(status == 200 || status == 201, path + ": " + status);
  }

  private List<Resource> resourcesOf(Caller caller, String fileUrl) throws Exception {
    List<Resource> resources = new ArrayList<>();
    for (String line : expect(200, caller, "GET", fileUrl, null).body().strip().lines().toList()) {
      resources.add((Resource) CTX.newJsonParser().parseResource(line));
    }
    return resources;
  }

  // Jobs

  private record Match(String pollUrl, Map<String, String> files, String matchedGroup) {
  }

  private record Job(String pollUrl, JsonNode manifest, Map<String, String> files) {
  }

  private Match match(Caller caller, int bundles) throws Exception {
    return match(caller, bundles, null);
  }

  /** Runs $provider-member-match with the first bundles of the fixture and returns the matched Group. */
  private Match match(Caller caller, int bundles, String attestationUri) throws Exception {
    Job job = run(caller, expect(202, caller, "POST", "Group/$provider-member-match",
        matchRequest(bundles, attestationUri)));
    for (Resource resource : resourcesOf(caller, job.files().get("Group"))) {
      if (resource.getMeta().hasProfile(MATCH_PROFILE)) {
        return new Match(job.pollUrl(), job.files(), resource.getIdElement().getIdPart());
      }
    }
    throw new AssertionError("no matched Group");
  }

  private List<String> groupsOf(Match match) throws Exception {
    return resourcesOf(NO_CLAIMS, match.files().get("Group")).stream().map(r -> r.getIdElement().getIdPart()).toList();
  }

  private Job export(Caller caller, String group, Parameters request) throws Exception {
    return run(caller, expect(202, caller, "POST", "Group/" + group + "/$davinci-data-export", encode(request)));
  }

  private Job run(Caller caller, HttpResponse<String> kickoff) throws Exception {
    String pollUrl = kickoff.headers().firstValue("Content-Location").orElseThrow();
    await().atMost(3, TimeUnit.MINUTES).pollInterval(1, TimeUnit.SECONDS).until(() -> {
      try {
        jobMaintenanceService.runActiveJobMaintenancePass();
      } catch (Exception e) {
        // a maintenance pass may already be running; polling continues
      }
      int status = send(caller, "GET", pollUrl, null).statusCode();
      if (status >= 400) {
        throw new IllegalStateException("Job status " + status);
      }
      return status == 200;
    });
    JsonNode manifest = JSON.readTree(expect(200, caller, "GET", pollUrl, null).body());
    Map<String, String> files = new HashMap<>();
    for (JsonNode file : manifest.get("output")) {
      assertTrue(files.put(file.get("type").asText(), file.get("url").asText()) == null, manifest.toString());
    }
    return new Job(pollUrl, manifest, files);
  }

  private String matchRequest(int bundles, String attestationUri) throws Exception {
    Parameters request;
    try (InputStream in = getClass().getResourceAsStream("/provider-member-match/request.json")) {
      request = (Parameters) CTX.newJsonParser().parseResource(in);
    }
    request.getParameter().subList(bundles, request.getParameter().size()).clear();
    if (attestationUri != null) {
      Consent attestation = (Consent) request.getParameterFirstRep().getPart().stream()
          .filter(p -> "Consent".equals(p.getName())).findFirst().orElseThrow().getResource();
      attestation.getOrganization().add(0, new Reference().setIdentifier(
          new Identifier().setSystem(OWNER_SYSTEM).setValue(attestationUri)));
    }
    return encode(request);
  }

  private static Parameters snapshot() {
    Parameters request = new Parameters();
    request.addParameter("exportType", new CanonicalType(SNAPSHOT));
    return request;
  }

  private static String encode(Resource resource) {
    return CTX.newJsonParser().encodeResourceToString(resource);
  }

  // Bundles and labels

  private static List<String> ids(HttpResponse<String> response) throws Exception {
    return ids(JSON.readTree(response.body()));
  }

  private static List<String> ids(JsonNode bundle) {
    List<String> ids = new ArrayList<>();
    for (JsonNode entry : bundle.path("entry")) {
      ids.add(entry.at("/resource/resourceType").asText() + "/" + entry.at("/resource/id").asText());
    }
    return ids;
  }

  private static String next(JsonNode bundle) {
    for (JsonNode link : bundle.path("link")) {
      if ("next".equals(link.get("relation").asText())) {
        return link.get("url").asText();
      }
    }
    return null;
  }

  private static String label(Binary binary, String system) {
    return binary.getMeta().getSecurity().stream().filter(c -> system.equals(c.getSystem())).map(Coding::getCode)
        .findFirst().orElse(null);
  }
}
