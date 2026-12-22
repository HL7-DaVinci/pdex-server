package com.lantanagroup.pdex.login;

import com.lantanagroup.pdex.login.LoginClients.Discovery;
import com.lantanagroup.pdex.login.LoginClients.Kind;
import com.lantanagroup.pdex.login.LoginClients.PlainHttpException;
import com.lantanagroup.pdex.login.LoginClients.Target;
import com.lantanagroup.pdex.login.LoginSession.ClientAuth;
import com.lantanagroup.pdex.login.LoginSession.Pending;
import com.lantanagroup.pdex.login.LoginSession.TokenSet;
import com.lantanagroup.pdex.login.UdapClient.Endpoints;
import com.lantanagroup.pdex.login.UdapClient.Offer;
import com.lantanagroup.pdex.login.UdapClient.RefusedException;
import com.nimbusds.common.contenttype.ContentType;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.oauth2.sdk.AuthorizationRequest;
import com.nimbusds.oauth2.sdk.GrantType;
import com.nimbusds.oauth2.sdk.auth.PrivateKeyJWT;
import com.nimbusds.oauth2.sdk.http.HTTPRequest;
import com.nimbusds.oauth2.sdk.http.HTTPResponse;
import com.nimbusds.oauth2.sdk.id.ClientID;
import com.nimbusds.oauth2.sdk.id.State;
import com.nimbusds.oauth2.sdk.pkce.CodeVerifier;
import java.net.URI;
import java.security.GeneralSecurityException;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.interfaces.RSAPrivateKey;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import net.minidev.json.JSONObject;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpSession;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class LoginControllerTest {

	private static final String OWN = "/fhir";
	private static final Target TARGET = new Target(Kind.OWN, URI.create("http://app.example/fhir"),
			URI.create("http://127.0.0.1:8080/fhir"));
	private static final Discovery DISCOVERY = new Discovery(URI.create("https://as.example/authorize"),
			"https://as.example/authorize", URI.create("https://as.example/token"), "https://as.example/token", List.of(),
			null, null);

	private static final String B2B_TOKEN = "https://as.example/token";
	private static final String B2B_REGISTER = "https://as.example/register";
	private static final Offer B2B_OFFER = new Offer(new Endpoints(null, B2B_TOKEN, B2B_REGISTER),
			"https://app.example/fhir/b2b", List.of("system/*.rs"));
	private static final PrivateKey SIGNING_KEY = rsaKey();

	private final LoginClients clients = mock(LoginClients.class);
	private final UdapClient udap = mock(UdapClient.class);
	private final LoginController controller = new LoginController(clients, mock(IdTokenCheck.class), udap, true, true);
	private final MockHttpSession session = new MockHttpSession();

	@BeforeEach
	void ownServerHasADiscoveryDocument() throws Exception {
		when(clients.target(eq(OWN), any(), anyInt())).thenReturn(TARGET);
		when(clients.discover(TARGET)).thenReturn(DISCOVERY);
	}

	@Test
	void callbackWithNoPendingSignInOrAWrongStateAnswers400() throws Exception {
		assertEquals(400, controller.callback(new MockHttpServletRequest(), "s", "code-1", null).getStatusCode().value());
		LoginSession.of(session);
		assertEquals(400, callback("s", "code-1", null).getStatusCode().value());
		start(ClientAuth.NONE);
		assertEquals(400, callback(null, "code-1", null).getStatusCode().value());
		String state = start(ClientAuth.NONE);
		assertEquals(400, callback("other", "code-1", null).getStatusCode().value());
		verify(clients, never()).send(any(), any());
		when(clients.send(any(), any())).thenReturn(json(200, "{\"access_token\":\"at-1\",\"token_type\":\"Bearer\"}"));
		assertHome(callback(state, "code-1", null));
	}

	@Test
	void errorsAreKeptOneTimeWithTheirCodeOnlyWhenItIsValid() throws Exception {
		assertHome(callback(start(ClientAuth.NONE), null, "access_denied"));
		assertTrue(((String) status().get("error")).contains("access_denied"));
		assertFalse(status().containsKey("error"));

		assertHome(callback(start(ClientAuth.NONE), null, "bad\"code"));
		String error = (String) status().get("error");
		assertNotNull(error);
		assertFalse(error.contains("bad"), error);

		when(clients.send(any(), any())).thenReturn(json(400, "{\"error\":\"invalid_grant\"}"));
		assertHome(callback(start(ClientAuth.BASIC), "code-1", null));
		assertTrue(((String) status().get("error")).contains("invalid_grant"));
	}

	@Test
	void tokenTypeOtherThanBearerFailsTheSignIn() throws Exception {
		when(clients.send(any(), any()))
				.thenReturn(json(200, "{\"access_token\":\"at-1\",\"token_type\":\"DPoP\",\"expires_in\":60}"));
		assertHome(callback(start(ClientAuth.NONE), "code-1", null));
		Map<String, Object> status = status();
		assertEquals(false, status.get("signedIn"));
		assertNotNull(status.get("error"));
	}

	@Test
	void secondCallbackSendsNoSecondTokenCall() throws Exception {
		when(clients.send(any(), any())).thenReturn(json(200, "{\"access_token\":\"at-1\",\"token_type\":\"Bearer\"}"));
		String state = start(ClientAuth.NONE);
		assertHome(callback(state, "code-1", null));
		Map<String, Object> status = status();
		assertEquals(true, status.get("signedIn"));
		assertFalse(status.containsKey("expiresAt"));

		assertEquals(400, callback(state, "code-1", null).getStatusCode().value());
		ArgumentCaptor<HTTPRequest> sent = ArgumentCaptor.forClass(HTTPRequest.class);
		verify(clients, times(1)).send(eq(Kind.OWN), sent.capture());
		assertTrue(sent.getValue().getBody().contains("client_id=client-1"), sent.getValue().getBody());
		assertNull(sent.getValue().getAuthorization());
	}

	@Test
	void signInUsesSavedClientValuesAndAnEmptySecretKeepsTheSecretOfTheSameClientId() throws Exception {
		Map<String, String> signIn = Map.of("server", OWN, "authorizationEndpoint", DISCOVERY.authorizePublished(),
				"tokenEndpoint", DISCOVERY.tokenPublished());
		ResponseEntity<Object> refused = controller.login(withOrigin(), signIn);
		assertEquals(400, refused.getStatusCode().value());
		assertTrue(((String) refused.getBody()).contains("no client values"), (String) refused.getBody());
		verify(clients, never()).discover(any());

		assertEquals(204, save("client-1", "s3cret", "openid patient/*.rs"));
		assertEquals(204, save("client-1", "", "openid launch/patient"));
		Map<String, Object> status = status();
		assertEquals(Map.of("method", "client", "clientId", "client-1", "scope", "openid launch/patient", "hasSecret",
				true), status.get("client"));
		assertFalse(status.toString().contains("s3cret"), status.toString());
		ResponseEntity<Object> started = controller.login(withOrigin(), signIn);
		assertEquals(200, started.getStatusCode().value());
		State state = AuthorizationRequest.parse(URI.create((String) ((Map<?, ?>) started.getBody()).get("authorizeUrl")))
				.getState();
		Pending pending = LoginSession.of(session).takePending(state.getValue());
		assertEquals(ClientAuth.BASIC, pending.clientAuth());
		assertEquals("s3cret", pending.secret());
		assertEquals("openid launch/patient", pending.scope());

		assertEquals(204, controller.saveClient(fromApp(), Map.of("server", OWN, "method", "udap", "scope",
				"openid launch/patient")).getStatusCode().value());
		assertEquals(Map.of("method", "udap", "scope", "openid launch/patient"), status().get("client"));
		assertEquals(204, save("client-1", "", "openid launch/patient"));
		assertEquals(true, ((Map<?, ?>) status().get("client")).get("hasSecret"));
		assertEquals(204, save("client-2", "", "openid launch/patient"));
		assertEquals(false, ((Map<?, ?>) status().get("client")).get("hasSecret"));
	}

	@Test
	void plainHttpRefusalIsAStatusWithItsReason() throws Exception {
		String server = "http://fhir.example/fhir";
		PlainHttpException refusal = new PlainHttpException();
		when(clients.target(eq(server), any(), anyInt())).thenThrow(refusal);
		ResponseEntity<Object> response = controller.status(fromApp(), server);
		assertEquals(200, response.getStatusCode().value());
		assertEquals(Map.of("offered", false, "reason", "The server URL uses plain http. " + refusal.getMessage(),
				"plainHttp", true, "signedIn", false), response.getBody());

		doThrow(refusal).when(clients).discover(TARGET);
		assertEquals(true, status().get("plainHttp"));
	}

	@Test
	void statusGivesTheB2bOfferApartFromThePatientOffer() throws Exception {
		assertEquals(Map.of("offered", false, "reason", "This app has no UDAP certificate"), status().get("udapB2b"));

		when(udap.certificate()).thenReturn(Optional.of(mock(KeyStore.PrivateKeyEntry.class)));
		assertEquals(Map.of("offered", false, "reason", "The server publishes no UDAP metadata"),
				status().get("udapB2b"));
		JSONObject document = new JSONObject();
		when(udap.metadata(TARGET)).thenReturn(Optional.of(document));
		when(udap.offer(TARGET, document)).thenThrow(new RefusedException("no authorization endpoint"));
		when(udap.b2bOffer(TARGET, document)).thenReturn(B2B_OFFER);
		Map<String, Object> status = status();
		assertEquals(Map.of("offered", false, "reason", "no authorization endpoint"), status.get("udap"));
		assertEquals(Map.of("offered", true, "tokenEndpoint", B2B_TOKEN, "registrationEndpoint", B2B_REGISTER,
				"clientUri", "https://app.example/fhir/b2b"), status.get("udapB2b"));

		when(udap.metadata(TARGET)).thenThrow(new RefusedException("not a JSON object"));
		status = status();
		assertEquals(Map.of("offered", false, "reason", "not a JSON object"), status.get("udap"));
		assertEquals(Map.of("offered", false, "reason", "not a JSON object"), status.get("udapB2b"));
	}

	@Test
	void b2bTokenIsKeptWithItsGrantAndObjectAndReplacesThePatientToken() throws Exception {
		String patientState = start(ClientAuth.NONE);
		when(clients.send(any(), any())).thenReturn(json(200, "{\"access_token\":\"at-1\",\"token_type\":\"Bearer\"}"));
		assertHome(callback(patientState, "code-1", null));
		assertEquals("authorization_code", status().get("grant"));
		assertFalse(status().containsKey("hl7B2b"));

		mockB2bOffer();
		when(clients.send(any(), any())).thenReturn(json(200,
				"{\"access_token\":\"at-b2b\",\"token_type\":\"Bearer\",\"expires_in\":300,\"scope\":\"system/Group.rs\"}"));
		Map<String, Object> object = new LinkedHashMap<>();
		object.put("version", "1");
		object.put("organization_id", "org-a");
		ResponseEntity<Object> answer = controller.b2bToken(fromApp(), b2bBody("system/*.rs", object));
		assertEquals(200, answer.getStatusCode().value());
		assertEquals("system/Group.rs", ((Map<?, ?>) answer.getBody()).get("scope"));

		Map<String, Object> status = status();
		assertEquals(true, status.get("signedIn"));
		assertEquals("client_credentials", status.get("grant"));
		assertEquals(object, status.get("hl7B2b"));
		assertEquals("system/Group.rs", status.get("scope"));
		assertNotNull(status.get("expiresAt"));
		assertEquals("at-b2b", LoginSession.of(session).forTarget(TARGET).orElseThrow().accessToken());

		ArgumentCaptor<HTTPRequest> sent = ArgumentCaptor.forClass(HTTPRequest.class);
		verify(clients, times(2)).send(eq(Kind.OWN), sent.capture());
		HTTPRequest token = sent.getValue();
		assertEquals(B2B_TOKEN, token.getURL().toString());
		Map<String, List<String>> form = token.getBodyAsFormParameters();
		assertEquals(List.of("client_credentials"), form.get("grant_type"));
		assertEquals(List.of("system/*.rs"), form.get("scope"));
		assertEquals(List.of("1"), form.get("udap"));
		assertEquals(List.of("urn:ietf:params:oauth:client-assertion-type:jwt-bearer"), form.get("client_assertion_type"));
		verify(udap).registerB2b(TARGET, B2B_OFFER, "system/*.rs");
		verify(udap).b2bAssertion("b2b-client", B2B_TOKEN, object);

		assertEquals(204, controller.logout(fromApp(), Map.of("server", OWN)).getStatusCode().value());
		assertEquals(false, status().get("signedIn"));
	}

	@Test
	void b2bTokenWithNoObjectAndAnExpiredB2bTokenLeavesNoToken() throws Exception {
		mockB2bOffer();
		when(clients.send(any(), any())).thenReturn(json(200,
				"{\"access_token\":\"at-b2b\",\"token_type\":\"Bearer\",\"expires_in\":1}"));
		assertEquals(200, controller.b2bToken(fromApp(), b2bBody("system/*.rs", null)).getStatusCode().value());
		verify(udap).b2bAssertion("b2b-client", B2B_TOKEN, null);
		Map<String, Object> status = status();
		assertEquals("client_credentials", status.get("grant"));
		assertFalse(status.containsKey("hl7B2b"));
		assertEquals("system/*.rs", status.get("scope"));

		Thread.sleep(1100);
		assertEquals(false, status().get("signedIn"));
	}

	@Test
	void b2bTokenRefusals() throws Exception {
		mockB2bOffer();
		assertRefused(400, "scope", controller.b2bToken(fromApp(), b2bBody(" ", null)));
		Map<String, Object> notAnObject = new LinkedHashMap<>(b2bBody("system/*.rs", null));
		notAnObject.put("hl7B2b", List.of("x"));
		assertRefused(400, "hl7B2b", controller.b2bToken(fromApp(), notAnObject));
		Map<String, Object> otherEndpoint = new LinkedHashMap<>(b2bBody("system/*.rs", null));
		otherEndpoint.put("tokenEndpoint", "https://other.example/token");
		assertEquals(409, controller.b2bToken(fromApp(), otherEndpoint).getStatusCode().value());
		Map<String, Object> otherRegistration = new LinkedHashMap<>(b2bBody("system/*.rs", null));
		otherRegistration.put("registrationEndpoint", "https://other.example/register");
		assertEquals(409, controller.b2bToken(fromApp(), otherRegistration).getStatusCode().value());
		verify(clients, never()).send(any(), any());

		when(clients.send(any(), any())).thenReturn(json(400, "{\"error\":\"invalid_request\",\"error_description\":"
				+ "\"hl7-b2b \\\"organization_id\\\" is missing\\r\\n" + "y".repeat(1000) + "\"}"));
		ResponseEntity<Object> refused = controller.b2bToken(fromApp(), b2bBody("system/*.rs", Map.of("version", "1")));
		assertEquals(502, refused.getStatusCode().value());
		String reason = (String) refused.getBody();
		// The SDK drops each character of error_description outside the set of RFC 6749 section 5.2.
		assertTrue(reason.startsWith("The token endpoint answered with an error: invalid_request."
				+ " hl7-b2b organization_id is missingy"), reason);
		assertTrue(reason.length() < 400, reason);
		when(clients.send(any(), any())).thenReturn(json(400, "{\"error\":\"" + "c".repeat(2000) + "\"}"));
		reason = (String) controller.b2bToken(fromApp(), b2bBody("system/*.rs", null)).getBody();
		assertTrue(reason.startsWith("The token endpoint answered with an error: ccc"), reason);
		assertTrue(reason.length() < 400, reason);

		when(clients.send(any(), any())).thenReturn(json(200,
				"{\"access_token\":\"at-b2b\",\"token_type\":\"DPoP\",\"expires_in\":60}"));
		assertEquals(502, controller.b2bToken(fromApp(), b2bBody("system/*.rs", null)).getStatusCode().value());

		when(udap.registerB2b(any(), any(), any())).thenThrow(new RefusedException("registration refused"));
		assertRefused(502, "registration refused", controller.b2bToken(fromApp(), b2bBody("system/*.rs", null)));

		when(udap.b2bOffer(TARGET)).thenReturn(Optional.empty());
		assertEquals(400, controller.b2bToken(fromApp(), b2bBody("system/*.rs", null)).getStatusCode().value());
		assertEquals(false, status().get("signedIn"));

		MockHttpServletRequest noProof = new MockHttpServletRequest();
		noProof.setSession(session);
		assertEquals(403, controller.b2bToken(noProof, b2bBody("system/*.rs", null)).getStatusCode().value());
	}

	@Test
	void statusGivesTheScenarioOfAB2bToken() throws Exception {
		when(clients.send(any(), any())).thenReturn(json(200, "{\"access_token\":\"at-1\",\"token_type\":\"Bearer\"}"));
		assertHome(callback(start(ClientAuth.NONE), "code-1", null));
		assertFalse(status().containsKey("scenario"));

		mockB2bOffer();
		for (Object scenario : new Object[] {"payer", "provider", null}) {
			Map<String, Object> body = b2bBody("system/*.rs", null);
			body.put("scenario", scenario);
			assertEquals(200, controller.b2bToken(fromApp(), body).getStatusCode().value());
			assertEquals(scenario == null ? "provider" : scenario, status().get("scenario"));
		}
		assertEquals(200, controller.b2bToken(fromApp(), b2bBody("system/*.rs", null)).getStatusCode().value());
		assertEquals("provider", status().get("scenario"));
	}

	@Test
	void anUnknownScenarioSendsNoRequestAndKeepsTheTokenOfTheTarget() throws Exception {
		mockB2bOffer();
		when(clients.send(any(), any())).thenReturn(json(200, "{\"access_token\":\"at-1\",\"token_type\":\"Bearer\"}"));
		assertHome(callback(start(ClientAuth.NONE), "code-1", null));
		String sessionId = session.getId();
		for (Object scenario : new Object[] {"other", "", "Payer", 1, true, List.of("payer"), Map.of("payer", "payer")}) {
			Map<String, Object> body = b2bBody("system/*.rs", null);
			body.put("scenario", scenario);
			assertRefused(400, "scenario", controller.b2bToken(fromApp(), body));
		}
		verify(udap, never()).b2bOffer(any());
		verify(udap, never()).registerB2b(any(), any(), any());
		verify(clients, times(1)).send(any(), any());
		assertEquals(sessionId, session.getId());
		assertEquals("at-1", LoginSession.of(session).forTarget(TARGET).orElseThrow().accessToken());
		assertEquals("authorization_code", status().get("grant"));

		MockHttpServletRequest noSession = new MockHttpServletRequest();
		noSession.addHeader(LoginFilter.APP_HEADER, "1");
		Map<String, Object> body = b2bBody("system/*.rs", null);
		body.put("scenario", "other");
		assertRefused(400, "scenario", controller.b2bToken(noSession, body));
		assertNull(noSession.getSession(false));
	}

	@Test
	void refusedB2bTokenKeepsThePatientTokenOfTheTarget() throws Exception {
		when(clients.send(any(), any())).thenReturn(json(200, "{\"access_token\":\"at-1\",\"token_type\":\"Bearer\"}"));
		assertHome(callback(start(ClientAuth.NONE), "code-1", null));
		mockB2bOffer();
		when(clients.send(any(), any())).thenReturn(json(400, "{\"error\":\"invalid_request\"}"));
		assertEquals(502, controller.b2bToken(fromApp(), b2bBody("system/*.rs", null)).getStatusCode().value());
		Map<String, Object> status = status();
		assertEquals(true, status.get("signedIn"));
		assertEquals("authorization_code", status.get("grant"));
		assertEquals("at-1", LoginSession.of(session).forTarget(TARGET).orElseThrow().accessToken());
	}

	@Test
	void tokenViewGivesOnlyTheAccessTokenOfTheTarget() throws Exception {
		when(clients.send(any(), any())).thenReturn(json(200, "{\"access_token\":\"at-1\",\"token_type\":\"Bearer\"}"));
		assertHome(callback(start(ClientAuth.NONE), "code-1", null));
		assertToken("at-1", controller.token(fromApp(), OWN));
		assertFalse(status().toString().contains("at-1"));

		LoginSession.of(session).put(new TokenSet(Kind.OWN, TARGET.fhirBaseWithoutSlash(), "at-b2b", null, "system/*.rs",
				null, null, false, GrantType.CLIENT_CREDENTIALS, Map.of("version", "1"), "provider"));
		assertToken("at-b2b", controller.token(fromApp(), OWN));
		assertFalse(status().toString().contains("at-b2b"));
	}

	@Test
	void tokenViewRefusals() throws Exception {
		assertRefused(404, LoginController.NOT_ENABLED,
				new LoginController(clients, mock(IdTokenCheck.class), udap, false, true).token(fromApp(), OWN));
		LoginSession.of(session).put(new TokenSet(Kind.OWN, TARGET.fhirBaseWithoutSlash(), "at-1", null, "patient/*.rs",
				null, null, false, GrantType.AUTHORIZATION_CODE, null, null));
		MockHttpServletRequest noProof = new MockHttpServletRequest();
		noProof.setSession(session);
		assertRefused(403, LoginController.NO_PROOF, controller.token(noProof, OWN));
		ResponseEntity<Object> off =
				new LoginController(clients, mock(IdTokenCheck.class), udap, true, false).token(fromApp(), OWN);
		assertRefused(404, "not enabled", off);
		assertFalse(off.getBody().toString().contains("at-1"));

		MockHttpServletRequest noSession = new MockHttpServletRequest();
		noSession.addHeader(LoginFilter.APP_HEADER, "1");
		assertEquals(404, controller.token(noSession, OWN).getStatusCode().value());
		assertNull(noSession.getSession(false));

		String other = "https://other.example/fhir";
		when(clients.target(eq(other), any(), anyInt()))
				.thenReturn(new Target(Kind.TYPED, URI.create(other), URI.create(other)));
		ResponseEntity<Object> otherTarget = controller.token(fromApp(), other);
		assertRefused(404, "no token", otherTarget);
		assertFalse(otherTarget.getBody().toString().contains("at-1"));
		when(clients.target(eq("same-base"), any(), anyInt()))
				.thenReturn(new Target(Kind.TYPED, TARGET.fhirBase(), TARGET.discoveryBase()));
		assertRefused(404, "no token", controller.token(fromApp(), "same-base"));
		// The own server is matched by kind only, so the base check needs a typed server.
		URI typedBase = URI.create("https://a.example/fhir");
		LoginSession.of(session).put(new TokenSet(Kind.TYPED, typedBase, "at-typed", null, "patient/*.rs",
				null, null, false, GrantType.AUTHORIZATION_CODE, null, null));
		when(clients.target(eq("typed"), any(), anyInt())).thenReturn(new Target(Kind.TYPED, typedBase, typedBase));
		assertToken("at-typed", controller.token(fromApp(), "typed"));
		when(clients.target(eq("same-kind"), any(), anyInt()))
				.thenReturn(new Target(Kind.TYPED, URI.create(other), URI.create(other)));
		assertRefused(404, "no token", controller.token(fromApp(), "same-kind"));
		when(clients.target(eq("listed"), any(), anyInt())).thenReturn(new Target(Kind.LISTED, typedBase, typedBase));
		assertRefused(404, "no token", controller.token(fromApp(), "listed"));

		LoginSession.of(session).remove(Kind.OWN, TARGET.fhirBaseWithoutSlash());
		assertRefused(404, "no token", controller.token(fromApp(), OWN));
		LoginSession.of(session).put(new TokenSet(Kind.OWN, TARGET.fhirBaseWithoutSlash(), "at-old",
				Instant.now().minusSeconds(1), "patient/*.rs", null, null, false, GrantType.AUTHORIZATION_CODE, null, null));
		assertRefused(404, "no token", controller.token(fromApp(), OWN));

		when(clients.target(eq("x"), any(), anyInt())).thenThrow(new LoginClients.RefusedServerException());
		assertEquals(403, controller.token(fromApp(), "x").getStatusCode().value());
	}

	private static void assertToken(String expected, ResponseEntity<Object> response) {
		assertEquals(200, response.getStatusCode().value());
		assertEquals(Map.of("accessToken", expected), response.getBody());
		assertEquals("no-store", response.getHeaders().getCacheControl());
	}

	private void mockB2bOffer() throws Exception {
		when(udap.b2bOffer(TARGET)).thenReturn(Optional.of(B2B_OFFER));
		when(udap.registerB2b(any(), any(), any())).thenReturn("b2b-client");
		when(udap.b2bAssertion(any(), any(), any())).thenReturn(new PrivateKeyJWT(new ClientID("b2b-client"),
				URI.create(B2B_TOKEN), JWSAlgorithm.RS256, (RSAPrivateKey) SIGNING_KEY, null, null));
	}

	private static Map<String, Object> b2bBody(String scope, Map<String, Object> object) {
		Map<String, Object> body = new LinkedHashMap<>();
		body.put("server", OWN);
		body.put("scope", scope);
		body.put("tokenEndpoint", B2B_TOKEN);
		body.put("registrationEndpoint", B2B_REGISTER);
		if (object != null) {
			body.put("hl7B2b", object);
		}
		return body;
	}

	private static void assertRefused(int status, String text, ResponseEntity<Object> response) {
		assertEquals(status, response.getStatusCode().value());
		assertTrue(((String) response.getBody()).contains(text), (String) response.getBody());
	}

	private static PrivateKey rsaKey() {
		try {
			KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
			generator.initialize(2048);
			return generator.generateKeyPair().getPrivate();
		} catch (GeneralSecurityException e) {
			throw new IllegalStateException(e);
		}
	}

	private String start(ClientAuth clientAuth) {
		State state = new State();
		LoginSession.of(session).start(new Pending(OWN, TARGET, "client-1", clientAuth,
				clientAuth == ClientAuth.BASIC ? "s+e/c=r%e:t" : "", "openid patient/*.rs",
				URI.create("http://app.example/auth/callback"), state, new CodeVerifier(), DISCOVERY));
		return state.getValue();
	}

	private int save(String clientId, String secret, String scope) {
		return controller.saveClient(fromApp(), Map.of("server", OWN, "clientId", clientId, "clientSecret", secret,
				"scope", scope)).getStatusCode().value();
	}

	private ResponseEntity<Object> callback(String state, String code, String error) {
		return controller.callback(fromApp(), state, code, error);
	}

	@SuppressWarnings("unchecked")
	private Map<String, Object> status() {
		ResponseEntity<Object> response = controller.status(fromApp(), OWN);
		assertEquals(200, response.getStatusCode().value());
		return (Map<String, Object>) response.getBody();
	}

	private MockHttpServletRequest fromApp() {
		MockHttpServletRequest request = new MockHttpServletRequest();
		request.setSession(session);
		request.addHeader(LoginFilter.APP_HEADER, "1");
		return request;
	}

	// The sign-in start needs an Origin that passes the http rule, because the callback URL is on that origin.
	private MockHttpServletRequest withOrigin() {
		MockHttpServletRequest request = fromApp();
		request.addHeader(HttpHeaders.ORIGIN, "http://localhost:5173");
		return request;
	}

	private static void assertHome(ResponseEntity<Object> response) {
		assertEquals(302, response.getStatusCode().value());
		assertEquals("/", response.getHeaders().getFirst(HttpHeaders.LOCATION));
	}

	private static HTTPResponse json(int status, String body) {
		HTTPResponse response = new HTTPResponse(status);
		response.setEntityContentType(ContentType.APPLICATION_JSON);
		response.setBody(body);
		return response;
	}
}
