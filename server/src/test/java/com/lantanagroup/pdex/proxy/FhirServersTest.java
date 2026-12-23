package com.lantanagroup.pdex.proxy;

import com.lantanagroup.pdex.config.ConfigController;
import com.lantanagroup.pdex.config.FhirServers;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class FhirServersTest {

	private static final String PROPERTY = "app.fhir.servers";
	private static final FhirServers.Entry SERVER_A = new FhirServers.Entry("A", "https://a.example/fhir");

	@Test
	void readsEachForm() {
		assertEquals(List.of(SERVER_A), listForm().entries());
		assertEquals(List.of(SERVER_A), withSecret().entries());
		assertEquals(List.of(SERVER_A),
				new FhirServers(listFormEnvironment().withProperty(PROPERTY + "[0].secret", "s3")).entries());
		assertEquals(List.of(SERVER_A), stringForm("[{name:'A',url:'https://a.example/fhir',}]").entries());
		assertEquals(List.of(), new FhirServers(new MockEnvironment()).entries());
		assertEquals(List.of(), stringForm("").entries());
		assertEquals(List.of(), stringForm("  ").entries());
	}

	@Test
	void refusesABrokenValueAnEntryWithNoNameOrUrlAndABadUrl() {
		for (String value : List.of("[{", "null", "[]]", "[null]", "[{\"name\":\"A\"}]", "[{\"url\":\"https://a.example/fhir\"}]",
				"[{\"name\":\"\",\"url\":\"https://a.example/fhir\"}]")) {
			assertRefused(stringFormEnvironment(value));
		}
		assertRefused(new MockEnvironment().withProperty(PROPERTY + "[0]", "A"));
		for (String url : List.of(
				"ftp://a/fhir",
				"https://u:p@a/fhir",
				"https://a/fhir?x=1",
				"https://a/fhir#f",
				"http:/fhir",
				"https://a/my fhir",
				"https://hapi_server/fhir",
				"https://u:p@hapi_server/fhir")) {
			assertRefused(listFormEnvironment("A", url));
		}
	}

	@Test
	void acceptsRootRelativeUrl() {
		List<FhirServers.Entry> local = List.of(new FhirServers.Entry("Local", "/fhir"));
		assertEquals(local, stringForm("[{\"name\":\"Local\",\"url\":\"/fhir\"}]").entries());
		assertEquals(local, new FhirServers(listFormEnvironment("Local", "/fhir")).entries());
		for (String url : List.of("/", "//host/fhir", "/fhir?x=1", "/fhir#f", "fhir", "/fhir\\x")) {
			assertRefused(listFormEnvironment("Local", url));
		}
	}

	@Test
	void configHasNoExtraFieldAndOnlyTheFeaturesThatAreOn() throws Exception {
		String servers = "window.APP_CONFIG = {\"fhirServers\":[{\"name\":\"A\",\"url\":\"https://a.example/fhir\"}]";
		assertEquals(servers + "};", new ConfigController(withSecret(), false, true, false, true, true).getConfig());
		assertEquals(servers + ",\"proxy\":{\"passthrough\":false},\"login\":{\"people\":true}};",
				new ConfigController(withSecret(), true, false, true, true, false).getConfig());
		assertEquals(servers + ",\"proxy\":{\"passthrough\":true},\"login\":{\"tokenView\":true}};",
				new ConfigController(withSecret(), true, true, true, false, true).getConfig());
		assertEquals("window.APP_CONFIG = {\"fhirServers\":[{\"name\":\"Local\",\"url\":\"/fhir\"}],\"proxy\":{\"passthrough\":true},\"login\":{}};",
				new ConfigController(new FhirServers(listFormEnvironment("Local", "/fhir")), true, true, true, false, false).getConfig());
	}

	private static MockEnvironment listFormEnvironment() {
		return listFormEnvironment("A", "https://a.example/fhir");
	}

	private static MockEnvironment listFormEnvironment(String name, String url) {
		return new MockEnvironment()
				.withProperty(PROPERTY + "[0].name", name)
				.withProperty(PROPERTY + "[0].url", url);
	}

	private static MockEnvironment stringFormEnvironment(String value) {
		return new MockEnvironment().withProperty(PROPERTY, value);
	}

	private static FhirServers listForm() {
		return new FhirServers(listFormEnvironment());
	}

	private static FhirServers stringForm(String value) {
		return new FhirServers(stringFormEnvironment(value));
	}

	private static FhirServers withSecret() {
		return stringForm("[{\"name\":\"A\",\"url\":\"https://a.example/fhir\",\"secret\":\"s3\"}]");
	}

	private static void assertRefused(MockEnvironment environment) {
		IllegalStateException error = assertThrows(IllegalStateException.class, () -> new FhirServers(environment));
		assertTrue(error.getMessage().contains(PROPERTY), error.getMessage());
	}
}
