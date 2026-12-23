package com.lantanagroup.pdex.proxy;

import com.lantanagroup.pdex.config.FhirServers;
import com.lantanagroup.pdex.proxy.PublicAddresses.BlockedAddressException;
import java.io.IOException;
import java.net.ConnectException;
import com.sun.net.httpserver.HttpServer;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.SocketTimeoutException;
import java.net.URLEncoder;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import org.apache.hc.client5.http.ConnectTimeoutException;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.boot.http.client.ClientHttpRequestFactorySettings;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.client.ResourceAccessException;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * The responses that the proxy writes itself, before it opens a connection to an upstream server.
 */
class FrontendProxyControllerTest {

	private static final String LISTED = "https://listed.example/fhir";

	@Test
	void rootRelativeEntryWithASpaceDoesNotStopTheStart() throws IOException {
		// java.net.URI refuses the raw space in "/my fhir", so the controller starts only when it skips each
		// relative entry before it builds a base URI.
		FrontendProxyController controller = controller(true, false, "[{\"name\":\"Spaced\",\"url\":\"/my fhir\"}]");
		assertEquals(403, send(controller, "GET", url("http://localhost/my%20fhir/Patient")).getStatus());
	}

	static Stream<Arguments> ownErrors() {
		String patient = url(LISTED + "/Patient");
		return Stream.of(
				Arguments.of(404, false, true, "GET", patient),
				Arguments.of(405, true, true, "TRACE", patient),
				Arguments.of(400, true, true, "GET", null),
				Arguments.of(400, true, true, "GET", "url=%zz"),
				Arguments.of(403, true, false, "GET", url("https://other.example/fhir/Patient")),
				// The host of a listed server, outside its base path.
				Arguments.of(403, true, false, "GET", url("https://listed.example/admin")));
	}

	@ParameterizedTest
	@MethodSource("ownErrors")
	void ownErrorIsHardenedPlainText(int status, boolean enabled, boolean passthrough, String method, String query)
			throws IOException {
		MockHttpServletResponse response = send(controller(enabled, passthrough), method, query);
		assertEquals(status, response.getStatus());
		assertEquals(status == 405 ? "GET, HEAD, POST, PUT, PATCH, DELETE" : null, response.getHeader("Allow"));
		assertEquals("nosniff", response.getHeader("X-Content-Type-Options"));
		assertEquals("sandbox", response.getHeader("Content-Security-Policy"));
		assertTrue(response.getContentType().startsWith("text/plain"));
		assertFalse(response.getContentAsString().isBlank());
		// sendError commits the response and records an error message.
		assertFalse(response.isCommitted());
		assertNull(response.getErrorMessage());
	}

	@Test
	void refusesBodyThatAReaderTook() throws IOException {
		MockHttpServletRequest request = new MockHttpServletRequest("POST", "/proxy");
		request.setQueryString(url(LISTED + "/Patient"));
		request.setContent("{\"resourceType\":\"Patient\"}".getBytes(StandardCharsets.UTF_8));
		// A filter that called getReader takes the body, and getInputStream then throws.
		request.getReader();
		MockHttpServletResponse response = new MockHttpServletResponse();
		controller(true, true).proxy(request, response);
		assertEquals(400, response.getStatus());
		assertEquals(FrontendProxyController.INCOMPLETE_BODY, response.getContentAsString());
	}

	@Test
	void refusesBodyThatEndsEarly() throws IOException {
		HttpServer upstream = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		// Answers before it reads the body, so a reused connection would put the next request out of step.
		upstream.createContext("/", exchange -> {
			exchange.sendResponseHeaders(200, 2);
			exchange.getResponseBody().write("ok".getBytes(StandardCharsets.UTF_8));
			exchange.getResponseBody().flush();
			exchange.close();
		});
		upstream.start();
		try {
			String base = "http://127.0.0.1:" + upstream.getAddress().getPort() + "/fhir";
			MockHttpServletRequest request = new MockHttpServletRequest("PUT", "/proxy") {
				@Override
				public long getContentLengthLong() {
					return 100;
				}
			};
			request.setQueryString(url(base + "/Patient/1"));
			request.setContent("{\"resourceType\":\"Patient\"}".getBytes(StandardCharsets.UTF_8));
			request.addHeader("Content-Length", "100");
			MockHttpServletResponse response = new MockHttpServletResponse();
			FrontendProxyController controller = controller(true, false, "[{\"name\":\"Listed\",\"url\":\"" + base + "\"}]");
			controller.proxy(request, response);
			assertEquals(400, response.getStatus());
			assertEquals(FrontendProxyController.INCOMPLETE_BODY, response.getContentAsString());
			assertEquals(200, send(controller, "GET", url(base + "/Patient")).getStatus());
		} finally {
			upstream.stop(0);
		}
	}

	@Test
	void mapsUpstreamFailuresToStatus() throws IOException {
		InetAddress loopback = InetAddress.getByName("127.0.0.1");
		assertEquals(403, FrontendProxyController.statusFor(failure(new BlockedAddressException("internal", loopback))));
		assertEquals(504, FrontendProxyController.statusFor(failure(new ConnectTimeoutException("connect"))));
		assertEquals(504, FrontendProxyController.statusFor(failure(new SocketTimeoutException("read"))));
		assertEquals(502, FrontendProxyController.statusFor(failure(new ConnectException("refused"))));
		assertEquals(502, FrontendProxyController.statusFor(failure(new UnknownHostException("nowhere.example"))));
		assertEquals(502, FrontendProxyController.statusFor(new IllegalArgumentException("not sent")));
	}

	private static FrontendProxyController controller(boolean enabled, boolean passthrough) {
		return controller(enabled, passthrough, "[{\"name\":\"Listed\",\"url\":\"" + LISTED + "\"}]");
	}

	private static FrontendProxyController controller(boolean enabled, boolean passthrough, String fhirServers) {
		FhirServers servers = new FhirServers(new MockEnvironment().withProperty("app.fhir.servers", fhirServers));
		return new FrontendProxyController(servers, ClientHttpRequestFactorySettings.defaults(), enabled, passthrough,
				Duration.ofSeconds(5), Duration.ofSeconds(60));
	}

	private static MockHttpServletResponse send(FrontendProxyController controller, String method, String query)
			throws IOException {
		MockHttpServletRequest request = new MockHttpServletRequest(method, "/proxy");
		request.setQueryString(query);
		MockHttpServletResponse response = new MockHttpServletResponse();
		controller.proxy(request, response);
		return response;
	}

	// The same encoding as encodeURIComponent in the frontend, which writes a space as %20.
	private static String url(String destination) {
		return "url=" + URLEncoder.encode(destination, StandardCharsets.UTF_8).replace("+", "%20");
	}

	private static ResourceAccessException failure(IOException cause) {
		return new ResourceAccessException("I/O error", cause);
	}
}
