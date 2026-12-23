package com.lantanagroup.pdex.login;

import com.lantanagroup.pdex.login.IdTokenCheck.RejectedException;
import com.lantanagroup.pdex.login.LoginClients.Discovery;
import com.lantanagroup.pdex.login.LoginClients.Kind;
import com.lantanagroup.pdex.login.LoginClients.Target;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.PlainJWT;
import com.nimbusds.jwt.SignedJWT;
import com.nimbusds.oauth2.sdk.http.HTTPResponse;
import java.net.URI;
import java.security.KeyStore;
import java.security.interfaces.RSAPublicKey;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.Optional;
import java.util.stream.Stream;
import org.junit.jupiter.api.Named;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class IdTokenCheckTest {

	private static final String ISSUER = "https://as.test";
	private static final String CLIENT_ID = "client-7";
	private static final KeyStore.PrivateKeyEntry KEY = LoginTestKeys.create("uri:https://as.test");
	private static final KeyStore.PrivateKeyEntry OTHER_KEY = LoginTestKeys.create("uri:https://other.test");

	@Test
	void goodTokenGivesItsFhirUser() throws Exception {
		assertEquals(Optional.of("https://fhir.test/fhir/Patient/123"), fhirUser(signed(KEY, claims())));
	}

	static Stream<Named<String>> badTokens() throws Exception {
		return Stream.of(
				Named.of("signed with a different key", signed(OTHER_KEY, claims())),
				Named.of("different issuer", signed(KEY, claims().issuer("https://other.test"))),
				Named.of("different audience", signed(KEY, claims().audience("client-8"))),
				Named.of("expired", signed(KEY, claims().expirationTime(Date.from(Instant.now().minusSeconds(120))))),
				Named.of("alg none", new PlainJWT(claims().build()).serialize()));
	}

	@ParameterizedTest
	@MethodSource("badTokens")
	void badTokenIsRefused(String idToken) {
		assertThrows(RejectedException.class, () -> fhirUser(idToken));
	}

	/** Checks the token against an issuer whose key set holds only the public part of KEY. */
	private static Optional<String> fhirUser(String idToken) throws Exception {
		HTTPResponse keySet = new HTTPResponse(200);
		keySet.setBody(new JWKSet(new RSAKey.Builder((RSAPublicKey) KEY.getCertificate().getPublicKey()).build()).toString());
		LoginClients clients = mock(LoginClients.class);
		when(clients.send(any(), any())).thenReturn(keySet);
		URI fhirBase = URI.create("https://fhir.test/fhir");
		return new IdTokenCheck(clients).fhirUser(new Target(Kind.LISTED, fhirBase, fhirBase),
				new Discovery(null, null, null, null, List.of(), ISSUER, URI.create(ISSUER + "/jwks")), CLIENT_ID, idToken);
	}

	private static JWTClaimsSet.Builder claims() {
		Instant now = Instant.now();
		return new JWTClaimsSet.Builder()
				.issuer(ISSUER)
				.audience(CLIENT_ID)
				.subject("tester")
				.issueTime(Date.from(now))
				.expirationTime(Date.from(now.plusSeconds(300)))
				.claim("fhirUser", "Patient/123");
	}

	private static String signed(KeyStore.PrivateKeyEntry key, JWTClaimsSet.Builder claims) throws Exception {
		SignedJWT jwt = new SignedJWT(new JWSHeader(JWSAlgorithm.RS256), claims.build());
		jwt.sign(new RSASSASigner(key.getPrivateKey()));
		return jwt.serialize();
	}
}
