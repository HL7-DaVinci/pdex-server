package com.lantanagroup.pdex.people;

import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.api.dao.IFhirResourceDao;
import ca.uhn.fhir.jpa.searchparam.SearchParameterMap;
import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.param.TokenParam;
import ca.uhn.fhir.rest.param.UriParam;
import ca.uhn.fhir.rest.server.SimpleBundleProvider;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.stream.Stream;
import org.hl7.fhir.instance.model.api.IBaseResource;
import org.hl7.fhir.r4.model.Organization;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class PeopleControllerTest {

	private static final FhirContext FHIR = FhirContext.forR4Cached();
	private static final String PROV = type("prov");
	private static final String PAY = type("pay");

	private final DaoRegistry daoRegistry = mock(DaoRegistry.class);

	@Test
	void listsPractitionersAndPatientsWithTheirNames() throws Exception {
		dao("Practitioner", resource("{\"resourceType\":\"Practitioner\",\"id\":\"pr-1\","
				+ "\"name\":[{\"text\":\"Dr. Jane Doe\",\"given\":[\"Jane\"],\"family\":\"Doe\"}]}"));
		IFhirResourceDao<?> patients = dao("Patient",
				resource("{\"resourceType\":\"Patient\",\"id\":\"pa-1\",\"meta\":{\"versionId\":\"3\"},"
						+ "\"name\":[{\"given\":[\"Sam\",\"Lee\"],\"family\":\"Roe\"}]}"),
				resource("{\"resourceType\":\"Patient\",\"id\":\"pa-2\"}"));

		ResponseEntity<Object> response = controller(true).people(appRequest());

		assertEquals(200, response.getStatusCode().value());
		assertEquals("{\"practitioners\":[{\"id\":\"pr-1\",\"name\":\"Dr. Jane Doe\"}],"
						+ "\"patients\":[{\"id\":\"pa-1\",\"name\":\"Sam Lee Roe\"},{\"id\":\"pa-2\",\"name\":\"pa-2\"}],\"organizations\":[],"
						+ "\"payers\":[]}",
				new ObjectMapper().writeValueAsString(response.getBody()));
		ArgumentCaptor<SearchParameterMap> search = ArgumentCaptor.forClass(SearchParameterMap.class);
		verify(patients).search(search.capture(), any(RequestDetails.class));
		assertEquals(100, search.getValue().getCount());
		assertEquals("family", search.getValue().getSort().getParamName());
	}

	@Test
	void givesTheNpiOfAPractitionerAndNoOtherIdentifier() throws Exception {
		dao("Practitioner",
				resource("{\"resourceType\":\"Practitioner\",\"id\":\"pr-1\",\"name\":[{\"family\":\"Doe\"}],"
						+ "\"identifier\":[{\"system\":\"urn:other\",\"value\":\"x\"},"
						+ "{\"system\":\"http://hl7.org/fhir/sid/us-npi\",\"value\":\" \"},"
						+ "{\"system\":\"http://hl7.org/fhir/sid/us-npi\",\"value\":\"1234567893\"}]}"),
				resource("{\"resourceType\":\"Practitioner\",\"id\":\"pr-2\","
						+ "\"identifier\":[{\"system\":\"urn:other\",\"value\":\"x\"}]}"));

		ResponseEntity<Object> response = controller(true).people(appRequest());

		assertEquals("{\"practitioners\":[{\"id\":\"pr-1\",\"name\":\"Doe\",\"npi\":\"1234567893\"},"
						+ "{\"id\":\"pr-2\",\"name\":\"pr-2\"}],\"patients\":[],\"organizations\":[],\"payers\":[]}",
				new ObjectMapper().writeValueAsString(response.getBody()));
	}

	@Test
	void listsProviderOrganizationsWithAnNpi() throws Exception {
		IFhirResourceDao<?> organizations = dao("Organization",
				resource("{\"resourceType\":\"Organization\",\"id\":\"org-1\",\"name\":\"Clinic One\"," + PROV
						+ "\"identifier\":[{\"system\":\"http://hl7.org/fhir/sid/us-npi\",\"value\":\"1234567893\"}]}"),
				resource("{\"resourceType\":\"Organization\",\"id\":\"org-2\"," + PROV
						+ "\"identifier\":[{\"system\":\"http://hl7.org/fhir/sid/us-npi\",\"value\":\"1234567801\"}]}"),
				resource("{\"resourceType\":\"Organization\",\"id\":\"org-3\",\"name\":\"No NPI\"," + PROV
						+ "\"identifier\":[{\"system\":\"urn:other\",\"value\":\"1234567893\"}]}"));

		ResponseEntity<Object> response = controller(true).people(appRequest());

		assertEquals(200, response.getStatusCode().value());
		assertEquals("{\"practitioners\":[],\"patients\":[],\"organizations\":["
						+ "{\"id\":\"org-1\",\"name\":\"Clinic One\",\"npi\":\"1234567893\"},"
						+ "{\"id\":\"org-2\",\"name\":\"org-2\",\"npi\":\"1234567801\"}],\"payers\":[]}",
				new ObjectMapper().writeValueAsString(response.getBody()));
		ArgumentCaptor<SearchParameterMap> search = ArgumentCaptor.forClass(SearchParameterMap.class);
		verify(organizations, times(2)).search(search.capture(), any(RequestDetails.class));
		for (SearchParameterMap map : search.getAllValues()) {
			assertEquals(100, map.getCount());
			assertEquals("name", map.getSort().getParamName());
			assertEquals("http://terminology.hl7.org/CodeSystem/organization-type", type(map).getSystem());
			TokenParam identifier = (TokenParam) map.get("identifier").get(0).get(0);
			assertEquals("http://hl7.org/fhir/sid/us-npi", identifier.getSystem());
			assertNull(identifier.getValue());
		}
		assertEquals(List.of("prov", "pay"), search.getAllValues().stream().map(map -> type(map).getValue()).toList());
	}

	@Test
	void listsPayerOrganizationsWithAnNpi() throws Exception {
		dao("Organization",
				resource("{\"resourceType\":\"Organization\",\"id\":\"org-1\",\"name\":\"Clinic\"," + PROV
						+ "\"identifier\":[{\"system\":\"http://hl7.org/fhir/sid/us-npi\",\"value\":\"1234567893\"}]}"),
				payer("payer-1", "Plan One"),
				resource("{\"resourceType\":\"Organization\",\"id\":\"payer-2\",\"name\":\"No NPI\"," + PAY
						+ "\"identifier\":[{\"system\":\"urn:other\",\"value\":\"1234567893\"}]}"));

		ResponseEntity<Object> response = controller(true).people(appRequest());

		assertEquals("{\"practitioners\":[],\"patients\":[],"
						+ "\"organizations\":[{\"id\":\"org-1\",\"name\":\"Clinic\",\"npi\":\"1234567893\"}],"
						+ "\"payers\":[{\"id\":\"payer-1\",\"name\":\"Plan One\",\"npi\":\"1234567801\"}]}",
				new ObjectMapper().writeValueAsString(response.getBody()));
	}

	@Test
	void listsThePayerWithTheMostListsFirst() throws Exception {
		dao("Organization", payer("payer-1", "A"), payer("payer-2", "B"), payer("payer-3", "C"), payer("payer-4", "D"));
		IFhirResourceDao<?> groups = dao("Group",
				list("Organization/payer-3"), list("Organization/payer-4"), list("Organization/payer-3"),
				list("http://example.org/fhir/Organization/payer-2"), list("Organization/other"), list("Organization/other"),
				list("Organization/other"), resource("{\"resourceType\":\"Group\"}"));

		ResponseEntity<Object> response = controller(true).people(appRequest());

		assertEquals(List.of("payer-3", "payer-2", "payer-4", "payer-1"),
				new ObjectMapper().valueToTree(response.getBody()).path("payers").findValuesAsText("id"));
		ArgumentCaptor<SearchParameterMap> search = ArgumentCaptor.forClass(SearchParameterMap.class);
		verify(groups).search(search.capture(), any(RequestDetails.class));
		assertEquals("http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-treatment-relationship",
				((UriParam) search.getValue().get("_profile").get(0).get(0)).getValue());
	}

	@Test
	void namesTheListedOrganizationOfAnActiveRole() throws Exception {
		dao("Organization",
				resource("{\"resourceType\":\"Organization\",\"id\":\"org-1\",\"name\":\"Clinic\"," + PROV
						+ "\"identifier\":[{\"system\":\"http://hl7.org/fhir/sid/us-npi\",\"value\":\"1234567893\"}]}"));
		dao("Practitioner",
				resource("{\"resourceType\":\"Practitioner\",\"id\":\"pr-1\"}"),
				resource("{\"resourceType\":\"Practitioner\",\"id\":\"pr-2\"}"),
				resource("{\"resourceType\":\"Practitioner\",\"id\":\"pr-3\"}"),
				resource("{\"resourceType\":\"Practitioner\",\"id\":\"pr-4\"}"));
		IFhirResourceDao<?> roles = dao("PractitionerRole",
				role("r-1", "http://example.org/fhir/Practitioner/pr-1", "Organization/org-1", null),
				role("r-2", "Practitioner/pr-2", "Organization/payer-1", null),
				role("r-3", "Practitioner/pr-3", "Organization/org-1", false));

		ResponseEntity<Object> response = controller(true).people(appRequest());

		assertEquals("{\"practitioners\":[{\"id\":\"pr-1\",\"name\":\"pr-1\",\"organization\":\"org-1\"},"
						+ "{\"id\":\"pr-2\",\"name\":\"pr-2\"},{\"id\":\"pr-3\",\"name\":\"pr-3\"},"
						+ "{\"id\":\"pr-4\",\"name\":\"pr-4\"}],\"patients\":[],"
						+ "\"organizations\":[{\"id\":\"org-1\",\"name\":\"Clinic\",\"npi\":\"1234567893\"}],\"payers\":[]}",
				new ObjectMapper().writeValueAsString(response.getBody()));
		ArgumentCaptor<SearchParameterMap> search = ArgumentCaptor.forClass(SearchParameterMap.class);
		verify(roles).search(search.capture(), any(RequestDetails.class));
		assertEquals(100, search.getValue().getCount());
		assertEquals("_id", search.getValue().getSort().getParamName());
	}

	@Test
	void answers404WhenTheKeyIsOff() {
		assertEquals(404, controller(false).people(appRequest()).getStatusCode().value());
		verifyNoInteractions(daoRegistry);
	}

	private PeopleController controller(boolean enabled) {
		return new PeopleController(daoRegistry, FHIR, enabled);
	}

	/** A search with a type parameter gives only the Organizations of that type. */
	private IFhirResourceDao<?> dao(String type, IBaseResource... resources) {
		IFhirResourceDao<?> dao = mock(IFhirResourceDao.class);
		when(daoRegistry.isResourceTypeSupported(type)).thenReturn(true);
		doReturn(dao).when(daoRegistry).getResourceDao(type);
		when(dao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
				.thenAnswer(call -> new SimpleBundleProvider(Stream.of(resources)
						.filter(resource -> !(resource instanceof Organization organization)
								|| hasType(organization, call.getArgument(0)))
						.toList()));
		return dao;
	}

	private static boolean hasType(Organization organization, SearchParameterMap search) {
		TokenParam type = type(search);
		return organization.getType().stream().anyMatch(concept -> concept.hasCoding(type.getSystem(), type.getValue()));
	}

	private static TokenParam type(SearchParameterMap search) {
		return (TokenParam) search.get("type").get(0).get(0);
	}

	private static String type(String code) {
		return "\"type\":[{\"coding\":[{\"system\":\"http://terminology.hl7.org/CodeSystem/organization-type\",\"code\":\""
				+ code + "\"}]}],";
	}

	private static IBaseResource payer(String id, String name) {
		return resource("{\"resourceType\":\"Organization\",\"id\":\"" + id + "\",\"name\":\"" + name + "\"," + PAY
				+ "\"identifier\":[{\"system\":\"http://hl7.org/fhir/sid/us-npi\",\"value\":\"1234567801\"}]}");
	}

	private static IBaseResource list(String managingEntity) {
		return resource("{\"resourceType\":\"Group\",\"managingEntity\":{\"reference\":\"" + managingEntity + "\"}}");
	}

	private static IBaseResource role(String id, String practitioner, String organization, Boolean active) {
		return resource("{\"resourceType\":\"PractitionerRole\",\"id\":\"" + id + "\","
				+ (active == null ? "" : "\"active\":" + active + ",")
				+ "\"practitioner\":{\"reference\":\"" + practitioner + "\"},"
				+ "\"organization\":{\"reference\":\"" + organization + "\"}}");
	}

	private static IBaseResource resource(String json) {
		return FHIR.newJsonParser().parseResource(json);
	}

	private static MockHttpServletRequest appRequest() {
		MockHttpServletRequest request = new MockHttpServletRequest("GET", "/auth/people");
		request.addHeader("X-App-Request", "1");
		return request;
	}
}
