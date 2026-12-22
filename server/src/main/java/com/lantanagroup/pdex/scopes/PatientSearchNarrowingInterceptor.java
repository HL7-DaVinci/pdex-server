package com.lantanagroup.pdex.scopes;

import com.lantanagroup.pdex.auth.BearerTokenInterceptor;
import com.lantanagroup.pdex.common.ProviderAccessOwner;
import ca.uhn.fhir.interceptor.api.Hook;
import ca.uhn.fhir.interceptor.api.Pointcut;
import ca.uhn.fhir.rest.api.RestOperationTypeEnum;
import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.server.interceptor.auth.AuthorizedList;
import ca.uhn.fhir.rest.server.interceptor.auth.SearchNarrowingInterceptor;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.apache.commons.lang3.ArrayUtils;

/**
 * Narrows a type search of a token with a patient scope to the Patient compartment of the patient claim. A type that
 * a user or system scope with the letter s covers gets no narrowing, and the entries of a Bundle get none. A Group
 * search of a request with an owner value gets the owner identifier as one more identifier parameter.
 */
public class PatientSearchNarrowingInterceptor extends SearchNarrowingInterceptor {

	@Override
	protected AuthorizedList buildAuthorizedList(RequestDetails details) {
		// HAPI also narrows the GET entries of a Bundle and changes a read entry of a type in the Patient compartment
		// into a search, so a Bundle gets no narrowing.
		if (details.getRestOperationType() == RestOperationTypeEnum.TRANSACTION) {
			return null;
		}
		if (!(details.getUserData().get(BearerTokenInterceptor.CLAIMS_KEY) instanceof Map<?, ?> claims)
				|| !(claims.get("patient") instanceof String patient)
				|| patient.isBlank()) {
			return null;
		}
		List<SmartScope> scopes = SmartScope.parse(claims.get("scope"));
		if (scopes.stream().noneMatch(scope -> "patient".equals(scope.prefix()))
				|| ScopeAuthorizationInterceptor.searchable(scopes, details.getResourceName())) {
			return null;
		}
		return new AuthorizedList().addCompartment("Patient/" + patient);
	}

	/**
	 * Adds the owner identifier to a Group search, so that each page holds only the Groups of the owner, also the pages
	 * that are read with no token. A second value of a parameter is an AND, as the search narrowing of HAPI adds it.
	 */
	@Hook(Pointcut.SERVER_INCOMING_REQUEST_POST_PROCESSED)
	public void narrowGroupSearch(RequestDetails details) {
		ProviderAccessOwner access = ProviderAccessOwner.of(details);
		if (details.getRestOperationType() != RestOperationTypeEnum.SEARCH_TYPE
				|| !"Group".equals(details.getResourceName())
				|| access == null
				|| access.owner() == null) {
			return;
		}
		Map<String, String[]> parameters = new HashMap<>(details.getParameters());
		String value = ProviderAccessOwner.identifierSearchValue(access.owner());
		parameters.merge("identifier", new String[] {value}, ArrayUtils::addAll);
		details.setParameters(parameters);
	}
}
