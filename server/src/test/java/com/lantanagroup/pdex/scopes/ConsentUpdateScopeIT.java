package com.lantanagroup.pdex.scopes;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import ca.uhn.fhir.jpa.starter.Application;
import com.lantanagroup.pdex.auth.TestIssuer;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.nimbusds.jose.JOSEException;
import com.nimbusds.jwt.JWTClaimsSet;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Shows what a patient token with the scope patient/Consent.cu can and cannot update. The server setup is the setup
 * of AuthScopesIT. Each test makes its own data with the bypass header, because the tests share one database.
 */
@ActiveProfiles("test")
@SpringBootTest(
		webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		classes = {Application.class},
		properties = {
			"spring.datasource.url=jdbc:h2:mem:consentupdatescopeit",
			// Sets the FHIR version of the server project. The application-test.yaml of the starter has R4.
			"hapi.fhir.fhir_version=R4",
			"hapi.fhir.allow_external_references=true",
			"app.auth.enabled=true",
			"app.auth.scopes.enabled=true",
			"app.auth.bypass-header=X-Bypass-Auth",
			"spring.ai.mcp.server.enabled=false",
			"spring.main.allow-bean-definition-overriding=true",
			"management.health.elasticsearch.enabled=false",
			"spring.jpa.properties.hibernate.search.backend.directory.type=local-heap"
		})
class ConsentUpdateScopeIT {

	private static final String BYPASS_HEADER = "X-Bypass-Auth";
	private static final String PATIENT = "{\"resourceType\":\"Patient\"}";
	private static final String DENIED = "The token does not allow this request";
	private static final String SCOPE = "patient/*.rs patient/Consent.cu";
	private static final ObjectMapper JSON = new ObjectMapper();
	private static final HttpClient HTTP = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
	private static final TestIssuer ISSUER = new TestIssuer();

	@LocalServerPort
	private int port;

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
	void createsAndUpdatesAConsentOfThePatient() throws Exception {
		String a = create("Patient", PATIENT);

		HttpResponse<String> created = expect(201, SCOPE, a, "POST", "Consent", consent(null, a, "permit"));
		String id = JSON.readTree(created.body()).get("id").asText();
		expect(200, SCOPE, a, "PUT", "Consent/" + id, consent(id, a, "deny"));
		assertEquals("deny", provisionType(id));
	}

	@Test
	void refusesAnUpdateOfAConsentOfAnotherPatient() throws Exception {
		String a = create("Patient", PATIENT);
		String b = create("Patient", PATIENT);
		String idOfB = create("Consent", consent(null, b, "permit"));

		expectDenied(SCOPE, a, "Consent/" + idOfB, consent(idOfB, b, "deny"));
		expectDenied(SCOPE, a, "Consent/" + idOfB, consent(idOfB, a, "deny"));
		assertEquals("permit", provisionType(idOfB));
	}

	@Test
	void refusesAnUpdateThatMovesAConsentToAnotherPatient() throws Exception {
		String a = create("Patient", PATIENT);
		String b = create("Patient", PATIENT);
		String id = create("Consent", consent(null, a, "permit"));

		expectDenied(SCOPE, a, "Consent/" + id, consent(id, b, "deny"));
		assertEquals("permit", provisionType(id));
		assertEquals("Patient/" + a, stored(id).at("/patient/reference").asText());
	}

	@Test
	void refusesAnUpdateWithACreateOnlyScope() throws Exception {
		String a = create("Patient", PATIENT);
		String id = create("Consent", consent(null, a, "permit"));

		expectDenied("patient/*.rs patient/Consent.c", a, "Consent/" + id, consent(id, a, "deny"));
		assertEquals("permit", provisionType(id));
	}

	private String provisionType(String id) throws Exception {
		return stored(id).at("/provision/type").asText();
	}

	private JsonNode stored(String id) throws Exception {
		HttpResponse<String> response = send(request("GET", "Consent/" + id, null)
				.header(BYPASS_HEADER, "1")
				.header("Cache-Control", "no-cache"));
		assertEquals(200, response.statusCode(), response.body());
		return JSON.readTree(response.body());
	}

	/** Returns a Consent of the patient. With a null id, the JSON has no id. */
	private static String consent(String id, String patient, String provisionType) {
		return "{\"resourceType\":\"Consent\"," + (id == null ? "" : "\"id\":\"" + id + "\",")
				+ "\"status\":\"active\","
				+ "\"scope\":{\"coding\":[{\"system\":\"http://terminology.hl7.org/CodeSystem/consentscope\","
				+ "\"code\":\"patient-privacy\"}]},"
				+ "\"category\":[{\"coding\":[{\"system\":\"http://terminology.hl7.org/CodeSystem/v3-ActCode\","
				+ "\"code\":\"IDSCL\"}]}],"
				+ "\"patient\":{\"reference\":\"Patient/" + patient + "\"},"
				+ "\"provision\":{\"type\":\"" + provisionType + "\"}}";
	}

	/** Sends a PUT that the scope check must refuse, and checks the denial text of the interceptor. */
	private void expectDenied(String scope, String patient, String path, String body) throws Exception {
		String response = expect(403, scope, patient, "PUT", path, body).body();
		assertTrue(response.contains(DENIED), response);
	}

	/** Sends the request with a token that has the scope and the patient claim, and checks the status. */
	private HttpResponse<String> expect(int status, String scope, String patient, String method, String path, String body)
			throws Exception {
		HttpResponse<String> response =
				send(request(method, path, body).header("Authorization", "Bearer " + token(scope, patient)));
		assertEquals(
				status,
				response.statusCode(),
				method + " " + path + " with " + scope + " and patient " + patient + ": " + response.body());
		return response;
	}

	/** Makes a resource with the bypass header and returns its id. */
	private String create(String type, String body) throws Exception {
		HttpResponse<String> response = send(request("POST", type, body).header(BYPASS_HEADER, "1"));
		assertEquals(201, response.statusCode(), response.body());
		return JSON.readTree(response.body()).get("id").asText();
	}

	private static String token(String scope, String patient) throws JOSEException {
		JWTClaimsSet.Builder claims =
				new JWTClaimsSet.Builder().subject("it-client").claim("scope", scope).claim("patient", patient);
		return ISSUER.sign(claims);
	}

	private HttpRequest.Builder request(String method, String path, String body) {
		HttpRequest.Builder request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/fhir/" + path))
				.header("Accept", "application/fhir+json");
		if (body == null) {
			return request.method(method, BodyPublishers.noBody());
		}
		return request.header("Content-Type", "application/fhir+json").method(method, BodyPublishers.ofString(body));
	}

	private static HttpResponse<String> send(HttpRequest.Builder request) throws Exception {
		return HTTP.send(request.build(), BodyHandlers.ofString());
	}
}
