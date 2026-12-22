package com.lantanagroup.pdex.scopes;

import com.lantanagroup.pdex.auth.BearerTokenInterceptor;
import com.lantanagroup.pdex.providermembermatch.ProviderMatchGroups;
import ca.uhn.fhir.rest.api.RestOperationTypeEnum;
import ca.uhn.fhir.rest.api.server.SystemRequestDetails;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class PatientSearchNarrowingInterceptorTest {

	private static final String LIST = ProviderMatchGroups.TREATMENT_RELATIONSHIP_PROFILE;
	private static final String MATCH = ProviderMatchGroups.MATCH_PROFILE;
	private static final String NPI_FORM = "urn:oid:2.16.840.1.113883.4.6#1234567893";
	private static final String MANAGING_ENTITY = "managing-entity:Organization.identifier";
	private static final String NPI_TOKEN = "http://hl7.org/fhir/sid/us-npi|1234567893";
	private static final Map<String, List<String>> OWNER = Map.of("identifier", List.of("urn:ietf:rfc:3986|" + NPI_FORM));
	private static final Map<String, List<String>> PAYER = Map.of(MANAGING_ENTITY, List.of(NPI_TOKEN));

	@Test
	void searchForTheListProfileOnlyGetsTheManagingEntity() {
		assertEquals(PAYER, added(NPI_FORM, Map.of("_profile", values(LIST))));
		assertEquals(PAYER, added(NPI_FORM, Map.of("_profile", values(LIST, LIST))));
		assertEquals(PAYER, added(NPI_FORM, Map.of("_profile", values(LIST), "_profiles", values("x"), "_id", values("a"))));
	}

	@Test
	void valueOfTheRequestStaysNextToTheAddedValue() {
		assertEquals(Map.of(MANAGING_ENTITY, List.of("x|1", NPI_TOKEN)),
				added(NPI_FORM, Map.of("_profile", values(LIST), MANAGING_ENTITY, values("x|1"))));
	}

	@Test
	void eachOtherSearchKeepsTheOwnerIdentifier() {
		for (Map<String, String[]> request : List.<Map<String, String[]>>of(
				Map.of(),
				Map.of("_profile", values()),
				Map.of("_profile", values("")),
				Map.of("_profile", values(MATCH)),
				Map.of("_profile", values(LIST, MATCH)),
				Map.of("_profile", values(LIST, "")),
				Map.of("_profile", values(LIST + "," + MATCH)),
				Map.of("_profile", values(LIST + "," + LIST)),
				Map.of("_profile", values(LIST + ",")),
				Map.of("_profile", values(LIST + "|2.2.0")),
				Map.of("_profile", values(LIST + " ")),
				Map.of("_profile", values(LIST.toUpperCase())),
				Map.of("_profile:below", values(LIST)),
				Map.of("_profile", values(LIST), "_profile:below", values(LIST)),
				Map.of("_profile", values(LIST), "_profile:missing", values("false")),
				Map.of("_profile", values(LIST), "_profile.url", values(LIST)),
				Map.of("_PROFILE", values(LIST)))) {
			assertEquals(OWNER, added(NPI_FORM, request), request.keySet().toString());
		}
	}

	@Test
	void ownerValueInAnotherFormKeepsTheOwnerIdentifier() {
		assertEquals(Map.of("identifier", List.of("urn:ietf:rfc:3986|urn:org:a")),
				added("urn:org:a", Map.of("_profile", values(LIST))));
	}

	/** The parameters that differ from the parameters of the request. */
	private static Map<String, List<String>> added(String organizationId, Map<String, String[]> request) {
		SystemRequestDetails details = new SystemRequestDetails();
		details.setRestOperationType(RestOperationTypeEnum.SEARCH_TYPE);
		details.setResourceName("Group");
		details.getUserData().put(BearerTokenInterceptor.CLAIMS_KEY, Map.of("organization_id", organizationId));
		details.setParameters(request);
		new PatientSearchNarrowingInterceptor().narrowGroupSearch(details);
		return details.getParameters().entrySet().stream()
				.filter(parameter -> parameter.getValue() != request.get(parameter.getKey()))
				.collect(Collectors.toMap(Map.Entry::getKey, parameter -> List.of(parameter.getValue())));
	}

	private static String[] values(String... values) {
		return values;
	}
}
