package com.lantanagroup.pdex.scopes;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.rest.api.server.SystemRequestDetails;
import java.util.Map;
import org.junit.jupiter.api.Test;

class ScopeAuthorizationInterceptorTest {

	private final ScopeAuthorizationInterceptor interceptor =
			new ScopeAuthorizationInterceptor(FhirContext.forR4Cached(), null);

	private boolean allows(String resourceName, String operation, String scope) {
		SystemRequestDetails details = new SystemRequestDetails();
		details.setResourceName(resourceName);
		details.setOperation(operation);
		return interceptor.allowsOperation(details, SmartScope.parse(scope), Map.of("scope", scope));
	}

	@Test
	void systemGroupScopeCoversTheTwoProviderAccessStatusOperations() {
		for (String status : new String[] {"$provider-member-match-poll-status", "$davinci-data-export-poll-status"}) {
			assertTrue(allows(null, status, "system/Group.s"), status);
			assertTrue(allows(null, status, "system/Group.rs"), status);
			assertTrue(allows(null, status, "system/*.r"), status);
			assertFalse(allows(null, status, "patient/Group.rs"), status);
			assertFalse(allows(null, status, "user/Group.rs"), status);
			assertFalse(allows(null, status, "system/Patient.rs"), status);
		}
	}

	@Test
	void systemGroupScopeCoversNoOtherServerOperation() {
		assertFalse(allows(null, "$export-poll-status", "system/Group.rs"));
		assertFalse(allows(null, "$reindex", "system/Group.rs"));
		assertTrue(allows("Group", "$provider-member-match", "system/Group.s"));
	}
}
