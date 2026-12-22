package com.lantanagroup.pdex.people;

import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.api.dao.IFhirResourceDao;
import ca.uhn.fhir.jpa.searchparam.SearchParameterMap;
import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.param.TokenParam;
import ca.uhn.fhir.rest.server.SimpleBundleProvider;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import org.hl7.fhir.instance.model.api.IBaseResource;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class PeopleControllerTest {

	private static final FhirContext FHIR = FhirContext.forR4Cached();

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
						+ "\"patients\":[{\"id\":\"pa-1\",\"name\":\"Sam Lee Roe\"},{\"id\":\"pa-2\",\"name\":\"pa-2\"}],\"organizations\":[]}",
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
						+ "{\"id\":\"pr-2\",\"name\":\"pr-2\"}],\"patients\":[],\"organizations\":[]}",
				new ObjectMapper().writeValueAsString(response.getBody()));
	}

	@Test
	void listsProviderOrganizationsWithAnNpi() throws Exception {
		IFhirResourceDao<?> organizations = dao("Organization",
				resource("{\"resourceType\":\"Organization\",\"id\":\"org-1\",\"name\":\"Clinic One\","
						+ "\"identifier\":[{\"system\":\"http://hl7.org/fhir/sid/us-npi\",\"value\":\"1234567893\"}]}"),
				resource("{\"resourceType\":\"Organization\",\"id\":\"org-2\","
						+ "\"identifier\":[{\"system\":\"http://hl7.org/fhir/sid/us-npi\",\"value\":\"1234567801\"}]}"),
				resource("{\"resourceType\":\"Organization\",\"id\":\"org-3\",\"name\":\"No NPI\","
						+ "\"identifier\":[{\"system\":\"urn:other\",\"value\":\"1234567893\"}]}"));

		ResponseEntity<Object> response = controller(true).people(appRequest());

		assertEquals(200, response.getStatusCode().value());
		assertEquals("{\"practitioners\":[],\"patients\":[],\"organizations\":["
						+ "{\"id\":\"org-1\",\"name\":\"Clinic One\",\"npi\":\"1234567893\"},"
						+ "{\"id\":\"org-2\",\"name\":\"org-2\",\"npi\":\"1234567801\"}]}",
				new ObjectMapper().writeValueAsString(response.getBody()));
		ArgumentCaptor<SearchParameterMap> search = ArgumentCaptor.forClass(SearchParameterMap.class);
		verify(organizations).search(search.capture(), any(RequestDetails.class));
		assertEquals(100, search.getValue().getCount());
		assertEquals("name", search.getValue().getSort().getParamName());
		TokenParam type = (TokenParam) search.getValue().get("type").get(0).get(0);
		assertEquals("http://terminology.hl7.org/CodeSystem/organization-type", type.getSystem());
		assertEquals("prov", type.getValue());
		TokenParam identifier = (TokenParam) search.getValue().get("identifier").get(0).get(0);
		assertEquals("http://hl7.org/fhir/sid/us-npi", identifier.getSystem());
		assertNull(identifier.getValue());
	}

	@Test
	void namesTheListedOrganizationOfAnActiveRole() throws Exception {
		dao("Organization",
				resource("{\"resourceType\":\"Organization\",\"id\":\"org-1\",\"name\":\"Clinic\","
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
						+ "\"organizations\":[{\"id\":\"org-1\",\"name\":\"Clinic\",\"npi\":\"1234567893\"}]}",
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

	private IFhirResourceDao<?> dao(String type, IBaseResource... resources) {
		IFhirResourceDao<?> dao = mock(IFhirResourceDao.class);
		when(daoRegistry.isResourceTypeSupported(type)).thenReturn(true);
		doReturn(dao).when(daoRegistry).getResourceDao(type);
		when(dao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
				.thenReturn(new SimpleBundleProvider(List.of(resources)));
		return dao;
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
