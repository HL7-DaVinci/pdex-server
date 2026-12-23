package com.lantanagroup.pdex.auth;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import ca.uhn.fhir.jpa.starter.Application;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.cert.X509Certificate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Boots the full server with the bearer token check, the SMART configuration and the UDAP metadata on. The OpenID
 * document of TestIssuer names another issuer, so a valid token passes only when app.auth.jwks-uri binds. The
 * certificate is a test file, so the server fetches no certificate.
 */
@ActiveProfiles("test")
@SpringBootTest(
		webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		classes = {Application.class},
		properties = {
			"spring.datasource.url=jdbc:h2:mem:authresourceit",
			// Sets the FHIR version of the server project. The application-test.yaml of the starter has R4.
			"hapi.fhir.fhir_version=R4",
			"hapi.fhir.server_address=" + AuthResourceIT.BASE_URL,
			"app.auth.enabled=true",
			"app.auth.public-endpoints[0]=Patient",
			"app.auth.bypass-header=X-Bypass-Auth",
			"app.auth.static-token=it-static-token",
			"app.auth.smart.enabled=true",
			"app.auth.smart.capabilities=launch-standalone,sso-openid-connect",
			"app.auth.udap.enabled=true",
			"spring.ai.mcp.server.enabled=false",
			"spring.main.allow-bean-definition-overriding=true",
			"management.health.elasticsearch.enabled=false",
			"spring.jpa.properties.hibernate.search.backend.directory.type=local-heap"
		})
class AuthResourceIT {

	static final String BASE_URL = "http://localhost:8080/fhir";
	private static final String AUDIENCE = "fhir-api";
	private static final String PASSWORD = "changeit";
	private static final ObjectMapper JSON = new ObjectMapper();
	private static final HttpClient HTTP = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
	private static final AtomicInteger UDAP_READS = new AtomicInteger();
	private static final TestIssuer ISSUER = new TestIssuer()
			.serve("/.well-known/openid-configuration", () -> Map.of(
					"issuer", "https://as.test",
					"jwks_uri", "https://as.test/jwks",
					"authorization_endpoint", "https://as.test/authorize",
					"token_endpoint", "https://as.test/token",
					"code_challenge_methods_supported", List.of("plain", "S256")))
			.serve("/.well-known/udap", () -> {
				UDAP_READS.incrementAndGet();
				return Map.of(
					"authorization_endpoint", "https://as.test/udap/authorize",
					"token_endpoint", "https://as.test/udap/token",
					"registration_endpoint", "https://as.test/udap/register",
					"scopes_supported", List.of("openid", "system/*.rs"));
			});

	@TempDir
	static Path directory;

	@LocalServerPort
	private int port;

	@Autowired
	private KeyStore.PrivateKeyEntry udapCertificate;

	@DynamicPropertySource
	static void issuerAndCertificate(DynamicPropertyRegistry registry) throws Exception {
		registry.add("app.auth.issuer", ISSUER::url);
		registry.add("app.auth.audience", () -> AUDIENCE);
		registry.add("app.auth.jwks-uri", () -> ISSUER.url() + "/jwks");
		Path keystore = TestCertificates.selfSigned(directory, "RSA", "uri:" + BASE_URL, PASSWORD);
		registry.add("app.auth.udap.cert-file", keystore::toString);
		registry.add("app.auth.udap.cert-password", () -> PASSWORD);
	}

	@AfterAll
	static void stopIssuer() {
		ISSUER.stop();
	}

	@Test
	void eachWayPastTheTokenCheckBindsItsProperty() throws Exception {
		HttpResponse<String> noToken = send(fhir("Observation"));
		assertEquals(401, noToken.statusCode(), noToken.body());
		assertEquals(Optional.of("Bearer"), noToken.headers().firstValue("WWW-Authenticate"));
		String token = ISSUER.sign(new JWTClaimsSet.Builder().audience(AUDIENCE).subject("it-user"));
		for (HttpRequest.Builder request : List.of(
				fhir("Observation").header("Authorization", "Bearer " + token),
				fhir("Observation").header("X-Bypass-Auth", "1"),
				fhir("Observation").header("Authorization", "Bearer it-static-token"),
				fhir("Patient"))) {
			HttpResponse<String> response = send(request);
			assertEquals(200, response.statusCode(), response.body());
		}
	}

	@Test
	void smartConfigurationIsPublicAndJson() throws Exception {
		JsonNode configuration = wellKnown("smart-configuration");
		assertEquals("https://as.test/token", configuration.get("token_endpoint").asText());
		assertEquals(JSON.valueToTree(List.of("launch-standalone", "sso-openid-connect")), configuration.get("capabilities"));
	}

	@Test
	void udapMetadataIsPublicAndSignedForTheBaseUrl() throws Exception {
		JsonNode metadata = wellKnown("udap");
		assertEquals("https://as.test/udap/token", metadata.get("token_endpoint").asText());
		assertEquals(BASE_URL, SignedJWT.parse(metadata.get("signed_metadata").asText()).getJWTClaimsSet().getIssuer());
		assertEquals(metadata.size(), wellKnown("udap?community=x").size());
		assertEquals(1, UDAP_READS.get());
		assertTrue(((X509Certificate) udapCertificate.getCertificate()).getSubjectAlternativeNames()
				.contains(List.of(6, BASE_URL)));
	}

	private JsonNode wellKnown(String name) throws Exception {
		HttpResponse<String> response = send(fhir(".well-known/" + name).header("Accept", "application/fhir+json"));
		assertEquals(200, response.statusCode(), response.body());
		assertEquals(Optional.of("application/json"), response.headers().firstValue("Content-Type"));
		return JSON.readTree(response.body());
	}

	private HttpRequest.Builder fhir(String path) {
		return HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/fhir/" + path));
	}

	private static HttpResponse<String> send(HttpRequest.Builder request) throws Exception {
		return HTTP.send(request.build(), BodyHandlers.ofString());
	}
}
