package com.lantanagroup.pdex.login;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.crypto.RSASSAVerifier;
import com.nimbusds.jose.util.Base64;
import com.nimbusds.jose.util.X509CertUtils;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.nimbusds.oauth2.sdk.GrantType;
import com.nimbusds.oauth2.sdk.ResponseType;
import com.nimbusds.oauth2.sdk.Scope;
import com.nimbusds.oauth2.sdk.auth.ClientAuthenticationMethod;
import com.nimbusds.oauth2.sdk.auth.JWTAuthenticationClaimsSet;
import com.nimbusds.oauth2.sdk.auth.PrivateKeyJWT;
import com.nimbusds.oauth2.sdk.client.ClientMetadata;
import com.nimbusds.oauth2.sdk.client.ClientRegistrationRequest;
import com.nimbusds.oauth2.sdk.http.HTTPRequest;
import com.nimbusds.oauth2.sdk.http.HTTPResponse;
import com.nimbusds.oauth2.sdk.id.Audience;
import com.nimbusds.oauth2.sdk.id.ClientID;
import com.nimbusds.oauth2.sdk.id.JWTID;
import com.nimbusds.oauth2.sdk.util.JSONObjectUtils;
import java.io.IOException;
import java.net.URI;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.CertificateEncodingException;
import java.security.cert.CertificateException;
import java.security.cert.CertificateParsingException;
import java.security.cert.X509Certificate;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.text.ParseException;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Date;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;
import net.minidev.json.JSONObject;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.stereotype.Component;

/**
 * Reads and checks the signed UDAP metadata of a FHIR server, registers this app at each sign-in start, and signs
 * the two JWTs of a UDAP sign-in: the software statement of the registration and the client assertion of the
 * token call. The B2B client does the same for a client_credentials token, with the second URI name of the
 * certificate as its client URI. The key and the certificate chain come from the bean udapCertificate of
 * auth-udap. With no such bean, the app offers no UDAP sign-in.
 */
@Component
public class UdapClient {

	private static final Logger log = LoggerFactory.getLogger(UdapClient.class);

	// UDAP permits at most 5 minutes from iat to exp for a software statement and for a client assertion.
	private static final long LIFETIME_SECONDS = 300;

	// The type number of uniformResourceIdentifier in the subject alternative names (RFC 5280 section 4.2.1.6).
	private static final int URI_NAME = 6;

	private static final List<String> ENDPOINT_NAMES =
			List.of("authorization_endpoint", "token_endpoint", "registration_endpoint");

	// A client_credentials client never sends a browser to the authorization endpoint.
	private static final List<String> B2B_ENDPOINT_NAMES = List.of("token_endpoint", "registration_endpoint");

	private static final String CLAIMS_REASON = "The iss of the signed UDAP metadata is not a URI of its certificate,"
			+ " sub is not iss, or exp is not in the future";

	private static final String CANNOT_SIGN = "The certificate of this app cannot sign";

	/**
	 * A failed check, or a certificate that cannot sign. The message is a fixed reason with no value of a document,
	 * except that a refused B2B registration also gives the error and the error_description of the answer.
	 */
	public static final class RefusedException extends RuntimeException {
		private static final long serialVersionUID = 1L;

		RefusedException(String reason) {
			super(reason);
		}
	}

	/** The three endpoints of the signed metadata, as published. authorization is null for the B2B client. */
	public record Endpoints(String authorization, String token, String registration) {}

	/**
	 * The UDAP sign-in that a FHIR server offers: its signed endpoints, the client URI of this app, and the
	 * scopes_supported values of the plain metadata. The scope list is empty when the member is absent, empty, or
	 * not an array of strings.
	 */
	public record Offer(Endpoints endpoints, String clientUri, List<String> scopes) {}

	private final LoginClients clients;
	private final ObjectProvider<KeyStore.PrivateKeyEntry> certificate;
	private final String clientName;
	private final String contact;
	private final String logoUri;
	private final String configuredScope;
	private final String configuredB2bScope;

	public UdapClient(LoginClients clients, ObjectProvider<KeyStore.PrivateKeyEntry> certificate,
			@Value("${app.login.udap.client-name:}") String clientName,
			@Value("${app.login.udap.contact:}") String contact,
			@Value("${app.login.udap.logo-uri:}") String logoUri,
			@Value("${app.login.udap.scope:}") String configuredScope,
			@Value("${app.login.udap.b2b-scope:}") String configuredB2bScope) {
		this.clients = clients;
		this.certificate = certificate;
		this.clientName = clientName;
		this.contact = contact;
		this.logoUri = logoUri;
		this.configuredScope = configuredScope;
		this.configuredB2bScope = configuredB2bScope;
	}

	/**
	 * The key and the certificate chain of auth-udap, leaf first. Empty when auth-udap is absent, or when
	 * app.auth.enabled or app.auth.udap.enabled is false.
	 */
	public Optional<KeyStore.PrivateKeyEntry> certificate() {
		return Optional.ofNullable(certificate.getIfAvailable());
	}

	/**
	 * Reads {discoveryBase}/.well-known/udap with no credentials and runs the checks of checkMetadata. The iss must
	 * equal the FHIR base URL of a listed or typed server. The own server has no such compare.
	 *
	 * @return empty when the app has no certificate, or when the server answers 404 or 204 or gives no answer
	 * @throws RefusedException with a fixed reason for another status than 200, a body that is not a JSON object,
	 *     a leaf certificate of this app that clientUri refuses, or a failed check
	 */
	public Optional<Offer> offer(LoginClients.Target target) {
		return metadata(target).map(document -> offer(target, document));
	}

	/** The patient sign-in for the metadata that metadata gave. Throws as offer(target) does. */
	public Offer offer(LoginClients.Target target, JSONObject document) {
		String clientUri = clientUri();
		return new Offer(checkMetadata(document, expectedIssuer(target)), clientUri, scopes(document));
	}

	/**
	 * The B2B token path, with the checks of offer for the client_credentials grant. Throws as metadata and
	 * b2bOffer(target, document) do.
	 */
	public Optional<Offer> b2bOffer(LoginClients.Target target) {
		return metadata(target).map(document -> b2bOffer(target, document));
	}

	/**
	 * The B2B token path for the metadata that metadata gave. It needs no authorization endpoint.
	 *
	 * @throws RefusedException with a fixed reason for a leaf certificate that b2bClientUri refuses, or a failed check
	 */
	public Offer b2bOffer(LoginClients.Target target, JSONObject document) {
		String clientUri = b2bClientUri();
		return new Offer(checkMetadata(document, expectedIssuer(target), GrantType.CLIENT_CREDENTIALS), clientUri,
				scopes(document));
	}

	/**
	 * The JSON object of {discoveryBase}/.well-known/udap, read with no credentials.
	 *
	 * @return empty when the app has no certificate, or when the server answers 404 or 204 or gives no answer
	 * @throws RefusedException with a fixed reason for another status than 200 or a body that is not a JSON object
	 */
	public Optional<JSONObject> metadata(LoginClients.Target target) {
		if (certificate().isEmpty()) {
			return Optional.empty();
		}
		HTTPRequest request = new HTTPRequest(HTTPRequest.Method.GET, LoginClients.wellKnown(target.discoveryBase(), "udap"));
		request.setAccept("application/json");
		HTTPResponse response;
		try {
			response = clients.send(target.kind(), request);
		} catch (IOException e) {
			return Optional.empty();
		}
		int status = response.getStatusCode();
		if (status == 404 || status == 204) {
			return Optional.empty();
		}
		if (status != 200) {
			throw new RefusedException("The UDAP metadata of the server could not be read");
		}
		JSONObject document = jsonObject(response);
		if (document == null) {
			throw new RefusedException("The UDAP metadata of the server is not a JSON object");
		}
		return Optional.of(document);
	}

	private static String expectedIssuer(LoginClients.Target target) {
		return target.kind() == LoginClients.Kind.OWN ? null : target.fhirBase().toString();
	}

	/**
	 * Registers this app with a signed software statement. The body has only software_statement and udap. The scope
	 * of the statement comes from registrationScope with the scope list of the offer. The returned scope is not
	 * compared with the scope of the statement, and an answer with no redirect_uris passes.
	 *
	 * @param scope the scope of the sign-in
	 * @return the client_id of the answer, which is the client id of this sign-in only
	 * @throws RefusedException with a fixed reason for a failed call, an error answer, an answer with no
	 *     client_id, an empty grant_types (a cancelled registration), redirect_uris without the redirect URI, or a
	 *     certificate that cannot sign
	 */
	public String register(LoginClients.Target target, Offer offer, URI redirectUri, String scope) {
		String registration = offer.endpoints().registration();
		URI endpoint = URI.create(registration);
		ClientMetadata metadata = new ClientMetadata();
		metadata.setCustomField("udap", "1");
		HTTPResponse response = sendRegistration(target, endpoint, metadata,
				softwareStatement(clientUri(), registration, redirectUri, registrationScope(offer.scopes(), scope)));
		JSONObject answer = jsonObject(response);
		if (response.getStatusCode() != 200 && response.getStatusCode() != 201) {
			Object error = answer == null ? null : answer.get("error");
			throw new RefusedException("The registration endpoint answered with an error"
					+ LoginController.errorCode(error instanceof String code ? code : null));
		}
		if (!(answer != null && answer.get("client_id") instanceof String clientId) || clientId.isBlank()) {
			throw new RefusedException("The registration answer has no client_id");
		}
		if (answer.get("grant_types") instanceof List<?> grants && grants.isEmpty()) {
			throw new RefusedException("The registration answer has an empty grant_types, so the registration is cancelled");
		}
		if (answer.containsKey("redirect_uris")
				&& !(answer.get("redirect_uris") instanceof List<?> uris && uris.contains(redirectUri.toString()))) {
			throw new RefusedException("The redirect_uris of the registration answer do not hold the redirect URI of"
					+ " this sign-in");
		}
		return clientId;
	}

	/**
	 * Registers the B2B client with a signed software statement for the client_credentials grant, before each token
	 * request. The statement has no redirect URI and no response type, and the answer is not checked for them.
	 *
	 * @param tokenScope the scope of the token request
	 * @return the client_id of the answer
	 * @throws RefusedException for a failed call, an error answer (with its error and error_description), an answer
	 *     with no client_id, an empty grant_types, or a certificate that cannot sign
	 */
	public String registerB2b(LoginClients.Target target, Offer offer, String tokenScope) {
		String registration = offer.endpoints().registration();
		URI endpoint = URI.create(registration);
		ClientMetadata metadata = new ClientMetadata();
		metadata.setCustomField("udap", "1");
		HTTPResponse response = sendRegistration(target, endpoint, metadata, softwareStatement(offer.clientUri(),
				registration, null, b2bRegistrationScope(offer.scopes(), tokenScope)));
		JSONObject answer = jsonObject(response);
		if (response.getStatusCode() != 200 && response.getStatusCode() != 201) {
			throw new RefusedException("The registration endpoint answered with an error" + LoginController.errorDetail(
					answer == null ? null : answer.get("error"), answer == null ? null : answer.get("error_description")));
		}
		if (!(answer != null && answer.get("client_id") instanceof String clientId) || clientId.isBlank()) {
			throw new RefusedException("The registration answer has no client_id");
		}
		if (answer.get("grant_types") instanceof List<?> grants && grants.isEmpty()) {
			throw new RefusedException("The registration answer has an empty grant_types, so the registration is cancelled");
		}
		return clientId;
	}

	private HTTPResponse sendRegistration(LoginClients.Target target, URI endpoint, ClientMetadata metadata,
			SignedJWT statement) {
		HTTPRequest request = new ClientRegistrationRequest(endpoint, metadata, statement, null).toHTTPRequest();
		try {
			return clients.send(target.kind(), request);
		} catch (IOException e) {
			// A cause message can hold the full request URL, so the log gives only the host, the port, and the class
			// of the cause.
			log.warn("The registration call to {}://{}{} failed: {}", endpoint.getScheme(), endpoint.getHost(),
					endpoint.getPort() < 0 ? "" : ":" + endpoint.getPort(),
					NestedExceptionUtils.getMostSpecificCause(e).getClass().getName());
			throw new RefusedException("The registration call failed");
		}
	}

	/**
	 * The scope of the B2B software statement is app.login.udap.b2b-scope when it is not blank, else the
	 * scopesSupported values that start with system/, else (with none of them) the token scope.
	 */
	String b2bRegistrationScope(List<String> scopesSupported, String tokenScope) {
		if (!configuredB2bScope.isBlank()) {
			return configuredB2bScope.trim();
		}
		String system = scopesSupported == null ? "" : scopesSupported.stream()
				.filter(value -> value.startsWith("system/"))
				.collect(Collectors.joining(" "));
		return system.isEmpty() ? tokenScope.trim() : system;
	}

	/**
	 * The scope of the software statement is app.login.udap.scope when it is not blank, else the scopesSupported
	 * values that do not start with system/ followed by each value of the sign-in scope that they do not hold, else
	 * (with no scopesSupported values) the sign-in scope.
	 */
	String registrationScope(List<String> scopesSupported, String signInScope) {
		if (!configuredScope.isBlank()) {
			return configuredScope.trim();
		}
		Set<String> values = new LinkedHashSet<>();
		if (scopesSupported != null) {
			scopesSupported.stream().filter(value -> !value.startsWith("system/")).forEach(values::add);
		}
		values.addAll(Arrays.asList(signInScope.trim().split("\\s+")));
		return String.join(" ", values);
	}

	/**
	 * The client URI is the iss and the sub of the software statement.
	 *
	 * @return the first URI subject alternative name of the leaf certificate
	 * @throws IllegalStateException when the app has no certificate
	 * @throws RefusedException for a leaf certificate outside its validity period or with no URI subject
	 *     alternative name
	 */
	public String clientUri() {
		X509Certificate leaf = (X509Certificate) entry().getCertificate();
		try {
			leaf.checkValidity();
		} catch (CertificateException e) {
			throw new RefusedException("The certificate of this app is outside its validity period");
		}
		String uri = firstUri(leaf);
		if (uri == null) {
			throw new RefusedException("The certificate of this app has no URI subject alternative name");
		}
		return uri;
	}

	/**
	 * The B2B client URI is the iss and the sub of the B2B software statement.
	 *
	 * @return the second URI subject alternative name of the leaf certificate
	 * @throws IllegalStateException when the app has no certificate
	 * @throws RefusedException for a leaf certificate outside its validity period or with no second URI subject
	 *     alternative name
	 */
	public String b2bClientUri() {
		X509Certificate leaf = (X509Certificate) entry().getCertificate();
		try {
			leaf.checkValidity();
		} catch (CertificateException e) {
			throw new RefusedException("The certificate of this app is outside its validity period");
		}
		List<String> uris = uris(leaf);
		if (uris.size() < 2) {
			throw new RefusedException("The certificate of this app has no second URI subject alternative name for the"
					+ " B2B client. Delete a fetched certificate so that the server fetches it again, or give a certificate"
					+ " file with a second URI name.");
		}
		return uris.get(1);
	}

	/** @return the first URI subject alternative name, byte for byte as the certificate has it, or null */
	static String firstUri(X509Certificate leaf) {
		List<String> uris = uris(leaf);
		return uris.isEmpty() ? null : uris.get(0);
	}

	/**
	 * Runs the eight checks of the signed metadata in order, and the first check that fails stops the sign-in. No
	 * check follows the certificate chain to a trust anchor.
	 *
	 * @param document the JSON object of {fhirBase}/.well-known/udap
	 * @param expectedIssuer the FHIR base URL that iss must equal, or null for the own server. The own server reads
	 *     itself over loopback, and the origin of the app can differ from the base URL that auth-udap signs.
	 * @return the three signed endpoints
	 * @throws RefusedException with a fixed reason that names the failed check
	 */
	static Endpoints checkMetadata(JSONObject document, String expectedIssuer) {
		return checkMetadata(document, expectedIssuer, GrantType.AUTHORIZATION_CODE);
	}

	/**
	 * The checks of checkMetadata for one grant. For client_credentials the authorization endpoint is not checked,
	 * grant_types_supported must hold client_credentials, and authorization is null in the result.
	 */
	static Endpoints checkMetadata(JSONObject document, String expectedIssuer, GrantType grant) {
		boolean b2b = GrantType.CLIENT_CREDENTIALS.equals(grant);
		List<String> endpointNames = b2b ? B2B_ENDPOINT_NAMES : ENDPOINT_NAMES;
		SignedJWT signed;
		try {
			signed = document.get("signed_metadata") instanceof String text ? SignedJWT.parse(text) : null;
		} catch (ParseException e) {
			signed = null;
		}
		List<Base64> x5c = signed == null ? null : signed.getHeader().getX509CertChain();
		if (signed == null || !JWSAlgorithm.RS256.equals(signed.getHeader().getAlgorithm()) || x5c == null
				|| x5c.isEmpty()) {
			throw new RefusedException("The UDAP metadata has no signed_metadata that is an RS256 JWS with an x5c header");
		}

		X509Certificate certificate = X509CertUtils.parse(x5c.get(0).decode());
		if (!verifies(signed, certificate)) {
			throw new RefusedException("The signature of the signed UDAP metadata does not verify with its x5c certificate");
		}

		try {
			certificate.checkValidity();
		} catch (CertificateException e) {
			throw new RefusedException("The x5c certificate of the signed UDAP metadata is outside its validity period");
		}

		JWTClaimsSet claims;
		try {
			claims = signed.getJWTClaimsSet();
		} catch (ParseException e) {
			throw new RefusedException(CLAIMS_REASON);
		}
		String iss = claims.getIssuer();
		Date exp = claims.getExpirationTime();
		if (iss == null || !uris(certificate).contains(iss) || !iss.equals(claims.getSubject()) || exp == null
				|| !exp.after(new Date())) {
			throw new RefusedException(CLAIMS_REASON);
		}

		if (expectedIssuer != null && !withoutTrailingSlash(iss).equals(withoutTrailingSlash(expectedIssuer))) {
			throw new RefusedException("The iss of the signed UDAP metadata is not the base URL of the FHIR server");
		}

		for (String name : endpointNames) {
			Object plain = document.get(name);
			if (!(plain instanceof String) || !plain.equals(claims.getClaim(name))) {
				throw new RefusedException("An endpoint of the UDAP metadata differs from its signed value");
			}
		}

		Object grants = document.get("grant_types_supported");
		if (document.containsKey("grant_types_supported")
				&& !(grants instanceof List<?> list && list.contains(grant.getValue()))) {
			throw new RefusedException("The grant_types_supported of the UDAP metadata does not hold " + grant.getValue());
		}

		Endpoints endpoints = new Endpoints(b2b ? null : (String) claims.getClaim("authorization_endpoint"),
				(String) claims.getClaim("token_endpoint"), (String) claims.getClaim("registration_endpoint"));
		try {
			for (String name : endpointNames) {
				LoginClients.requireHttp(URI.create((String) claims.getClaim(name)));
			}
		} catch (IllegalArgumentException e) {
			throw new RefusedException("A signed endpoint of the UDAP metadata is not an https URL,"
					+ " or an http URL on localhost or a loopback address");
		}
		return endpoints;
	}

	/**
	 * The software statement of a registration. The header has the full certificate chain in x5c, leaf first.
	 *
	 * @param registrationEndpoint the signed registration_endpoint as published, which is the aud value
	 * @param redirectUri the redirect URI of the authorization_code client, or null for the client_credentials
	 *     client, whose statement has no redirect_uris and no response_types
	 * @throws IllegalStateException when the app has no certificate
	 * @throws RefusedException when the certificate cannot sign, or when app.login.udap.logo-uri is not a valid URI
	 */
	SignedJWT softwareStatement(String clientUri, String registrationEndpoint, URI redirectUri, String scope) {
		KeyStore.PrivateKeyEntry entry = entry();
		ClientMetadata metadata = new ClientMetadata();
		metadata.setName(clientName);
		metadata.setEmailContacts(List.of(contact));
		try {
			metadata.setLogoURI(URI.create(logoUri));
		} catch (IllegalArgumentException e) {
			throw new RefusedException("app.login.udap.logo-uri is not a valid URI");
		}
		if (redirectUri == null) {
			metadata.setGrantTypes(Set.of(GrantType.CLIENT_CREDENTIALS));
		} else {
			metadata.setRedirectionURIs(Set.of(redirectUri));
			metadata.setGrantTypes(Set.of(GrantType.AUTHORIZATION_CODE));
			metadata.setResponseTypes(Set.of(ResponseType.CODE));
		}
		metadata.setTokenEndpointAuthMethod(ClientAuthenticationMethod.PRIVATE_KEY_JWT);
		metadata.setScope(Scope.parse(scope));
		Instant issuedAt = now();
		try {
			JWTClaimsSet claims = new JWTClaimsSet.Builder(JWTClaimsSet.parse(metadata.toJSONObject()))
					.issuer(clientUri)
					.subject(clientUri)
					.audience(registrationEndpoint)
					.issueTime(Date.from(issuedAt))
					.expirationTime(Date.from(issuedAt.plusSeconds(LIFETIME_SECONDS)))
					.jwtID(new JWTID().getValue())
					.build();
			SignedJWT statement = new SignedJWT(
					new JWSHeader.Builder(JWSAlgorithm.RS256).x509CertChain(x5c(entry)).build(), claims);
			statement.sign(new RSASSASigner(rsaKey(entry)));
			return statement;
		} catch (ParseException e) {
			throw new IllegalStateException("The client metadata is not a valid claims set");
		} catch (JOSEException e) {
			throw new RefusedException(CANNOT_SIGN);
		}
	}

	/**
	 * Makes one client assertion for each token call. The header has the full certificate chain in x5c, leaf first.
	 *
	 * @param tokenEndpoint the signed token_endpoint as published, which is the aud value
	 * @throws IllegalStateException when the app has no certificate
	 * @throws RefusedException when the certificate cannot sign
	 */
	public PrivateKeyJWT assertion(String clientId, String tokenEndpoint) {
		KeyStore.PrivateKeyEntry entry = entry();
		Instant issuedAt = now();
		try {
			return new PrivateKeyJWT(
					new JWTAuthenticationClaimsSet(new ClientID(clientId), List.of(new Audience(tokenEndpoint)),
							Date.from(issuedAt.plusSeconds(LIFETIME_SECONDS)), null, Date.from(issuedAt), new JWTID()),
					JWSAlgorithm.RS256, rsaKey(entry), null, x5c(entry), null, null);
		} catch (JOSEException e) {
			throw new RefusedException(CANNOT_SIGN);
		}
	}

	/**
	 * The client assertion of a B2B token request. A non-null hl7B2b goes into the claim extensions as the value of
	 * hl7-b2b with no change and no check, so that a tester can send an object with a missing or wrong member. A
	 * null hl7B2b gives the assertion of assertion, with no extensions claim.
	 *
	 * @throws IllegalStateException when the app has no certificate
	 * @throws RefusedException when the certificate cannot sign
	 */
	public PrivateKeyJWT b2bAssertion(String clientId, String tokenEndpoint, Map<String, Object> hl7B2b) {
		if (hl7B2b == null) {
			return assertion(clientId, tokenEndpoint);
		}
		KeyStore.PrivateKeyEntry entry = entry();
		Instant issuedAt = now();
		JWTClaimsSet claims = new JWTClaimsSet.Builder(
				new JWTAuthenticationClaimsSet(new ClientID(clientId), List.of(new Audience(tokenEndpoint)),
						Date.from(issuedAt.plusSeconds(LIFETIME_SECONDS)), null, Date.from(issuedAt), new JWTID())
						.toJWTClaimsSet())
				.claim("extensions", Map.of("hl7-b2b", hl7B2b))
				.build();
		SignedJWT signed = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).x509CertChain(x5c(entry)).build(),
				claims);
		try {
			signed.sign(new RSASSASigner(rsaKey(entry)));
		} catch (JOSEException e) {
			throw new RefusedException(CANNOT_SIGN);
		}
		return new PrivateKeyJWT(signed);
	}

	private static List<String> scopes(JSONObject document) {
		if (!(document.get("scopes_supported") instanceof List<?> values)
				|| !values.stream().allMatch(String.class::isInstance)) {
			return List.of();
		}
		return values.stream().map(String.class::cast).toList();
	}

	// A body that is not a JSON object gives null.
	private static JSONObject jsonObject(HTTPResponse response) {
		try {
			return JSONObjectUtils.parse(response.getBody());
		} catch (com.nimbusds.oauth2.sdk.ParseException e) {
			return null;
		}
	}

	private KeyStore.PrivateKeyEntry entry() {
		return certificate().orElseThrow(() -> new IllegalStateException("The app has no UDAP certificate"));
	}

	private static RSAPrivateKey rsaKey(KeyStore.PrivateKeyEntry entry) {
		if (entry.getPrivateKey() instanceof RSAPrivateKey key) {
			return key;
		}
		throw new RefusedException("The key of the certificate of this app is not an RSA key");
	}

	private static List<Base64> x5c(KeyStore.PrivateKeyEntry entry) {
		List<Base64> chain = new ArrayList<>();
		try {
			for (Certificate certificate : entry.getCertificateChain()) {
				chain.add(Base64.encode(certificate.getEncoded()));
			}
		} catch (CertificateEncodingException e) {
			throw new RefusedException(CANNOT_SIGN);
		}
		return chain;
	}

	// The certificate and the signature come from the document, so any failure of the check gives false.
	private static boolean verifies(SignedJWT signed, X509Certificate certificate) {
		try {
			return certificate != null && certificate.getPublicKey() instanceof RSAPublicKey key
					&& signed.verify(new RSASSAVerifier(key));
		} catch (JOSEException | RuntimeException e) {
			return false;
		}
	}

	private static List<String> uris(X509Certificate certificate) {
		try {
			Collection<List<?>> names = certificate.getSubjectAlternativeNames();
			return names == null ? List.of() : names.stream()
					.filter(name -> Integer.valueOf(URI_NAME).equals(name.get(0)))
					.map(name -> (String) name.get(1))
					.toList();
		} catch (CertificateParsingException e) {
			return List.of();
		}
	}

	private static String withoutTrailingSlash(String uri) {
		return uri.endsWith("/") ? uri.substring(0, uri.length() - 1) : uri;
	}

	// JWT times have a resolution of one second.
	private static Instant now() {
		return Instant.now().truncatedTo(ChronoUnit.SECONDS);
	}
}
