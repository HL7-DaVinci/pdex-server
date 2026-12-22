package com.lantanagroup.pdex.login;

import com.lantanagroup.pdex.login.LoginClients.Kind;
import com.lantanagroup.pdex.login.LoginClients.Target;
import com.lantanagroup.pdex.login.UdapClient.Endpoints;
import com.lantanagroup.pdex.login.UdapClient.Offer;
import com.lantanagroup.pdex.login.UdapClient.RefusedException;
import com.nimbusds.common.contenttype.ContentType;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.crypto.RSASSAVerifier;
import com.nimbusds.jose.util.Base64;
import com.nimbusds.jose.util.X509CertUtils;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.nimbusds.oauth2.sdk.GrantType;
import com.nimbusds.oauth2.sdk.http.HTTPRequest;
import com.nimbusds.oauth2.sdk.http.HTTPResponse;
import com.nimbusds.oauth2.sdk.util.JSONObjectUtils;
import java.net.URI;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.interfaces.RSAPublicKey;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import net.minidev.json.JSONObject;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.support.StaticListableBeanFactory;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class UdapClientTest {

	private static final String AUTHORIZE = "https://as.test/authorize";
	private static final String TOKEN = "https://as.test/token";
	private static final String REGISTER = "https://as.test/register";
	private static final Endpoints ENDPOINTS = new Endpoints(AUTHORIZE, TOKEN, REGISTER);
	private static final String FHIR_SERVER = "https://fhir.test/fhir";

	private static final KeyStore.PrivateKeyEntry A = LoginTestKeys.create("uri:https://app.test/fhir");
	private static final KeyStore.PrivateKeyEntry B = LoginTestKeys.create("uri:https://ca.test");
	private static final KeyStore.PrivateKeyEntry FHIR_KEY = LoginTestKeys.create("uri:https://fhir.test/fhir/");
	private static final String B2B_URI = "https://app.test/fhir/b2b";
	private static final KeyStore.PrivateKeyEntry TWO_NAMES =
			LoginTestKeys.create("uri:https://app.test/fhir,uri:" + B2B_URI);
	private static final KeyStore.PrivateKeyEntry OTHER_KEY = LoginTestKeys.create("uri:https://other.test/fhir");

	private final UdapClient udap = new UdapClient(mock(LoginClients.class), clientCertificate(), "udap-test",
			"mailto:admin@localhost", "https://build.fhir.org/icon-fhir-16.png", "", "");

	@Test
	void acceptsSignedMetadataAndSignsTheStatementAndTheAssertion() throws Exception {
		// The signed iss has one trailing slash more than the server entry.
		assertEquals(ENDPOINTS, UdapClient.checkMetadata(
				metadata(FHIR_KEY, FHIR_KEY.getCertificate(), "https://fhir.test/fhir/"), FHIR_SERVER));
		assertEquals("https://app.test/fhir", udap.clientUri());

		SignedJWT statement = signedByTheClient(udap.softwareStatement("https://app.test/fhir", REGISTER,
				URI.create("http://localhost:5173/auth/callback"), "openid patient/*.rs"));
		JWTClaimsSet claims = statement.getJWTClaimsSet();
		assertEquals("https://app.test/fhir", claims.getIssuer());
		assertEquals("https://app.test/fhir", claims.getSubject());
		assertEquals(List.of(REGISTER), claims.getAudience());
		assertLivesFiveMinutes(claims);
		assertFalse(claims.getJWTID().isBlank());
		assertEquals("udap-test", claims.getStringClaim("client_name"));
		assertEquals(List.of("mailto:admin@localhost"), claims.getStringListClaim("contacts"));
		assertEquals("https://build.fhir.org/icon-fhir-16.png", claims.getStringClaim("logo_uri"));
		assertEquals(List.of("http://localhost:5173/auth/callback"), claims.getStringListClaim("redirect_uris"));
		assertEquals(List.of("authorization_code"), claims.getStringListClaim("grant_types"));
		assertEquals(List.of("code"), claims.getStringListClaim("response_types"));
		assertEquals("private_key_jwt", claims.getStringClaim("token_endpoint_auth_method"));
		assertEquals("openid patient/*.rs", claims.getStringClaim("scope"));

		JWTClaimsSet assertion = signedByTheClient(udap.assertion("client-7", TOKEN).getClientAssertion())
				.getJWTClaimsSet();
		assertEquals("client-7", assertion.getIssuer());
		assertEquals("client-7", assertion.getSubject());
		assertEquals(List.of(TOKEN), assertion.getAudience());
		assertLivesFiveMinutes(assertion);
		assertNotEquals(assertion.getJWTID(),
				udap.assertion("client-7", TOKEN).getClientAssertion().getJWTClaimsSet().getJWTID());

		List<String> supported = List.of("openid", "patient/*.rs", "system/*.rs");
		UdapClient configured = new UdapClient(mock(LoginClients.class), clientCertificate(), "udap-test",
				"mailto:admin@localhost", "https://build.fhir.org/icon-fhir-16.png", "openid user/*.rs", "");
		assertEquals("openid user/*.rs", configured.registrationScope(supported, "openid launch/patient"));
		assertEquals("openid patient/*.rs launch/patient", udap.registrationScope(supported, "openid launch/patient"));
		assertEquals("openid launch/patient", udap.registrationScope(null, "openid launch/patient"));
	}

	@Test
	void refusesMetadataWithABadSignature() throws Exception {
		JSONObject document = metadata(A, FHIR_KEY.getCertificate(), FHIR_SERVER);
		RefusedException e = assertThrows(RefusedException.class, () -> UdapClient.checkMetadata(document, FHIR_SERVER));
		assertTrue(e.getMessage().contains("signature"), e.getMessage());
	}

	@Test
	void refusesMetadataWhoseIssDoesNotFitTheServer() throws Exception {
		JSONObject document = metadata(OTHER_KEY, OTHER_KEY.getCertificate(), "https://other.test/fhir");
		RefusedException e = assertThrows(RefusedException.class, () -> UdapClient.checkMetadata(document, FHIR_SERVER));
		assertTrue(e.getMessage().contains("base URL"), e.getMessage());
		// The own server has no base URL to compare.
		assertEquals(ENDPOINTS, UdapClient.checkMetadata(document, null));
	}

	@Test
	void b2bOfferNeedsTheSecondUriAndClientCredentialsButNoAuthorizationEndpoint() throws Exception {
		JSONObject document = metadata(FHIR_KEY, FHIR_KEY.getCertificate(), "https://fhir.test/fhir/",
				Map.of("token_endpoint", TOKEN, "registration_endpoint", REGISTER), List.of("client_credentials"));
		assertEquals(new Endpoints(null, TOKEN, REGISTER),
				UdapClient.checkMetadata(document, FHIR_SERVER, GrantType.CLIENT_CREDENTIALS));
		// The patient sign-in keeps its checks: it needs the authorization endpoint and authorization_code.
		RefusedException patient = assertThrows(RefusedException.class,
				() -> UdapClient.checkMetadata(document, FHIR_SERVER));
		assertTrue(patient.getMessage().contains("endpoint"), patient.getMessage());

		JSONObject noClientCredentials = metadata(FHIR_KEY, FHIR_KEY.getCertificate(), "https://fhir.test/fhir/",
				Map.of("token_endpoint", TOKEN, "registration_endpoint", REGISTER), List.of("authorization_code"));
		RefusedException grant = assertThrows(RefusedException.class,
				() -> UdapClient.checkMetadata(noClientCredentials, FHIR_SERVER, GrantType.CLIENT_CREDENTIALS));
		assertTrue(grant.getMessage().contains("client_credentials"), grant.getMessage());
		JSONObject noRegistration = metadata(FHIR_KEY, FHIR_KEY.getCertificate(), "https://fhir.test/fhir/",
				Map.of("token_endpoint", TOKEN), null);
		assertThrows(RefusedException.class,
				() -> UdapClient.checkMetadata(noRegistration, FHIR_SERVER, GrantType.CLIENT_CREDENTIALS));

		LoginClients clients = mock(LoginClients.class);
		when(clients.send(any(), any())).thenReturn(json(200, document.toJSONString()));
		Target target = new Target(Kind.LISTED, URI.create(FHIR_SERVER), URI.create(FHIR_SERVER));
		UdapClient b2b = new UdapClient(clients, certificate(TWO_NAMES), "udap-test", "mailto:admin@localhost",
				"https://build.fhir.org/icon-fhir-16.png", "", "");
		JSONObject read = b2b.metadata(target).orElseThrow();
		assertEquals(new Offer(new Endpoints(null, TOKEN, REGISTER), B2B_URI, List.of()), b2b.b2bOffer(target, read));
		assertThrows(RefusedException.class, () -> b2b.offer(target, read));
		assertEquals("https://app.test/fhir", b2b.clientUri());

		// The B2B client needs its own URI name, so a certificate with one URI name gives no B2B offer and says how to
		// get a certificate with two names.
		RefusedException oneName = assertThrows(RefusedException.class, () -> udap.b2bOffer(target, read));
		assertTrue(oneName.getMessage().endsWith("Delete a fetched certificate so that the server fetches it again, or"
				+ " give a certificate file with a second URI name."), oneName.getMessage());
	}

	@Test
	void b2bRegistrationAsksForClientCredentialsAndTheSystemScopesOfTheTarget() throws Exception {
		LoginClients clients = mock(LoginClients.class);
		when(clients.send(any(), any())).thenReturn(json(201,
				"{\"client_id\":\"b2b-1\",\"redirect_uris\":[\"https://elsewhere.test/cb\"]}"));
		UdapClient b2b = new UdapClient(clients, certificate(TWO_NAMES), "udap-test", "mailto:admin@localhost",
				"https://build.fhir.org/icon-fhir-16.png", "openid patient/*.rs", "");
		Offer offer = new Offer(new Endpoints(null, TOKEN, REGISTER), B2B_URI,
				List.of("openid", "patient/*.rs", "system/*.rs", "system/Group.rs"));
		Target target = new Target(Kind.LISTED, URI.create(FHIR_SERVER), URI.create(FHIR_SERVER));
		// The answer is not checked for a redirect URI.
		assertEquals("b2b-1", b2b.registerB2b(target, offer, "system/Group.rs"));

		ArgumentCaptor<HTTPRequest> sent = ArgumentCaptor.forClass(HTTPRequest.class);
		verify(clients).send(eq(Kind.LISTED), sent.capture());
		JSONObject body = JSONObjectUtils.parse(sent.getValue().getBody());
		assertEquals("1", body.get("udap"));
		JWTClaimsSet claims = SignedJWT.parse((String) body.get("software_statement")).getJWTClaimsSet();
		assertEquals(B2B_URI, claims.getIssuer());
		assertEquals(B2B_URI, claims.getSubject());
		assertEquals(List.of(REGISTER), claims.getAudience());
		assertLivesFiveMinutes(claims);
		assertEquals(List.of("client_credentials"), claims.getStringListClaim("grant_types"));
		assertEquals("private_key_jwt", claims.getStringClaim("token_endpoint_auth_method"));
		assertEquals("system/*.rs system/Group.rs", claims.getStringClaim("scope"));
		assertFalse(claims.getClaims().containsKey("redirect_uris"), claims.toString());
		assertFalse(claims.getClaims().containsKey("response_types"), claims.toString());

		// The patient setting app.login.udap.scope does not apply to the B2B client.
		assertEquals("system/*.rs", b2b.b2bRegistrationScope(List.of("openid", "system/*.rs"), "system/Group.rs"));
		assertEquals("system/Group.rs", b2b.b2bRegistrationScope(List.of(), "system/Group.rs"));
		assertEquals("system/Group.rs", b2b.b2bRegistrationScope(List.of("openid"), " system/Group.rs "));
		UdapClient configured = new UdapClient(clients, certificate(TWO_NAMES), "udap-test", "mailto:admin@localhost",
				"https://build.fhir.org/icon-fhir-16.png", "", " system/*.cruds ");
		assertEquals("system/*.cruds", configured.b2bRegistrationScope(List.of("system/*.rs"), "system/Group.rs"));
	}

	@Test
	void b2bRegistrationRefusalHoldsTheErrorAndTheDescription() throws Exception {
		LoginClients clients = mock(LoginClients.class);
		when(clients.send(any(), any())).thenReturn(json(400,
				"{\"error\":\"invalid_client_metadata\",\"error_description\":\"Scope \\\"system/x\\\" is\\nnot allowed"
						+ "x".repeat(500) + "\"}"));
		UdapClient b2b = new UdapClient(clients, certificate(TWO_NAMES), "udap-test", "mailto:admin@localhost",
				"https://build.fhir.org/icon-fhir-16.png", "", "");
		Offer offer = new Offer(new Endpoints(null, TOKEN, REGISTER), B2B_URI, List.of());
		Target target = new Target(Kind.LISTED, URI.create(FHIR_SERVER), URI.create(FHIR_SERVER));
		RefusedException e = assertThrows(RefusedException.class, () -> b2b.registerB2b(target, offer, "system/*.rs"));
		assertTrue(e.getMessage().startsWith("The registration endpoint answered with an error: invalid_client_metadata."
				+ " Scope \"system/x\" is?not allowed"), e.getMessage());
		assertTrue(e.getMessage().length() < 400, e.getMessage());

		when(clients.send(any(), any())).thenReturn(json(400, "{\"error\":\"" + "c".repeat(2000) + "\"}"));
		e = assertThrows(RefusedException.class, () -> b2b.registerB2b(target, offer, "system/*.rs"));
		assertTrue(e.getMessage().length() < 400, e.getMessage());
	}

	@Test
	void b2bAssertionCarriesTheObjectAsSentOrNoExtensions() throws Exception {
		UdapClient b2b = new UdapClient(mock(LoginClients.class), clientCertificate(), "udap-test",
				"mailto:admin@localhost", "https://build.fhir.org/icon-fhir-16.png", "", "");
		Map<String, Object> object = JSONObjectUtils.parse("{\"version\":1,\"organization_id\":\"urn:oid:1.2#3\","
				+ "\"purpose_of_use\":[\"urn:oid:2.16.840.1.113883.5.8#TREAT\"],\"subject_name\":null,"
				+ "\"extra\":{\"flag\":true,\"n\":2.5}}");
		JWTClaimsSet withObject = signedByTheClient(b2b.b2bAssertion("b2b-1", TOKEN, object).getClientAssertion())
				.getJWTClaimsSet();
		assertEquals("b2b-1", withObject.getIssuer());
		assertEquals("b2b-1", withObject.getSubject());
		assertEquals(List.of(TOKEN), withObject.getAudience());
		assertLivesFiveMinutes(withObject);
		assertFalse(withObject.getJWTID().isBlank());
		assertEquals(Map.of("hl7-b2b", object), withObject.getJSONObjectClaim("extensions"));

		assertEquals(Map.of("hl7-b2b", Map.of()),
				signedByTheClient(b2b.b2bAssertion("b2b-1", TOKEN, Map.of()).getClientAssertion())
						.getJWTClaimsSet().getJSONObjectClaim("extensions"));
		JWTClaimsSet without = signedByTheClient(b2b.b2bAssertion("b2b-1", TOKEN, null).getClientAssertion())
				.getJWTClaimsSet();
		assertFalse(without.getClaims().containsKey("extensions"), without.toString());
		assertEquals("b2b-1", without.getIssuer());
	}

	private static ObjectProvider<KeyStore.PrivateKeyEntry> clientCertificate() {
		KeyStore.PrivateKeyEntry entry = new KeyStore.PrivateKeyEntry(A.getPrivateKey(),
				new Certificate[] {A.getCertificate(), B.getCertificate()});
		return new StaticListableBeanFactory(Map.of("udapCertificate", entry))
				.getBeanProvider(KeyStore.PrivateKeyEntry.class);
	}

	private static ObjectProvider<KeyStore.PrivateKeyEntry> certificate(KeyStore.PrivateKeyEntry entry) {
		return new StaticListableBeanFactory(Map.of("udapCertificate", entry))
				.getBeanProvider(KeyStore.PrivateKeyEntry.class);
	}

	/** UDAP metadata whose signed_metadata the key of signer signs, with the certificate in x5c. */
	private static JSONObject metadata(KeyStore.PrivateKeyEntry signer, Certificate certificate, String iss)
			throws Exception {
		return metadata(signer, certificate, iss, Map.of("authorization_endpoint", AUTHORIZE, "token_endpoint", TOKEN,
				"registration_endpoint", REGISTER), List.of("authorization_code"));
	}

	/** The endpoints go into the plain and the signed metadata. A null grants list leaves out grant_types_supported. */
	private static JSONObject metadata(KeyStore.PrivateKeyEntry signer, Certificate certificate, String iss,
			Map<String, String> endpoints, List<String> grants) throws Exception {
		Instant now = Instant.now().truncatedTo(ChronoUnit.SECONDS);
		JWTClaimsSet.Builder builder = new JWTClaimsSet.Builder()
				.issuer(iss)
				.subject(iss)
				.issueTime(Date.from(now))
				.expirationTime(Date.from(now.plusSeconds(60)))
				.jwtID(UUID.randomUUID().toString());
		endpoints.forEach(builder::claim);
		SignedJWT signed = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256)
				.x509CertChain(List.of(Base64.encode(certificate.getEncoded())))
				.build(), builder.build());
		signed.sign(new RSASSASigner(signer.getPrivateKey()));
		JSONObject document = new JSONObject();
		document.putAll(endpoints);
		if (grants != null) {
			document.put("grant_types_supported", grants);
		}
		document.put("signed_metadata", signed.serialize());
		return document;
	}

	private static HTTPResponse json(int status, String body) {
		HTTPResponse response = new HTTPResponse(status);
		response.setEntityContentType(ContentType.APPLICATION_JSON);
		response.setBody(body);
		return response;
	}

	/** Parses the serialized JWT and checks that the client key signs it, with the chain of the client in x5c. */
	private static SignedJWT signedByTheClient(SignedJWT jwt) throws Exception {
		SignedJWT parsed = SignedJWT.parse(jwt.serialize());
		assertEquals(JWSAlgorithm.RS256, parsed.getHeader().getAlgorithm());
		assertEquals(List.of(A.getCertificate(), B.getCertificate()), parsed.getHeader().getX509CertChain().stream()
				.map(certificate -> X509CertUtils.parse(certificate.decode()))
				.toList());
		assertTrue(parsed.verify(new RSASSAVerifier((RSAPublicKey) A.getCertificate().getPublicKey())));
		return parsed;
	}

	private static void assertLivesFiveMinutes(JWTClaimsSet claims) {
		assertEquals(300, ChronoUnit.SECONDS.between(claims.getIssueTime().toInstant(),
				claims.getExpirationTime().toInstant()));
	}
}
