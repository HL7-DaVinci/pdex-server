package com.lantanagroup.pdex.export;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.IdType;
import org.hl7.fhir.r4.model.Organization;
import org.hl7.fhir.r4.model.Parameters;
import org.hl7.fhir.r4.model.Reference;
import org.hl7.fhir.r4.model.StringType;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import com.lantanagroup.pdex.auth.BearerTokenInterceptor;
import com.lantanagroup.pdex.common.PayerResolver;
import com.lantanagroup.pdex.common.ProviderAccessOwner;
import com.lantanagroup.pdex.providermembermatch.ProviderMatchGroups;

import ca.uhn.fhir.batch2.api.IJobCoordinator;
import ca.uhn.fhir.batch2.model.JobInstanceStartRequest;
import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.api.dao.IFhirResourceDao;
import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.server.exceptions.BaseServerResponseException;
import ca.uhn.fhir.rest.server.exceptions.ForbiddenOperationException;
import ca.uhn.fhir.rest.server.exceptions.InternalErrorException;
import ca.uhn.fhir.rest.server.exceptions.InvalidRequestException;
import ca.uhn.fhir.rest.server.servlet.ServletRequestDetails;

/** The checks of the kick-off. A Group with no profile is refused by the 400 checks, so no job starts. */
class DavinciDataExportProviderTest {

  private final Group group = new Group();
  private final IJobCoordinator jobCoordinator = mock(IJobCoordinator.class);
  private final DavinciDataExportProvider provider;

  @SuppressWarnings("unchecked")
  DavinciDataExportProviderTest() {
    group.setId("Group/g1");
    group.addIdentifier(ProviderAccessOwner.identifier("urn:org:a"));
    IFhirResourceDao<Group> groupDao = mock(IFhirResourceDao.class);
    when(groupDao.read(any(IdType.class), any(RequestDetails.class))).thenReturn(group);
    DaoRegistry daoRegistry = mock(DaoRegistry.class);
    doReturn(groupDao).when(daoRegistry).getResourceDao(Group.class);
    PayerResolver payerResolver = mock(PayerResolver.class);
    when(payerResolver.resolve(any(), any())).thenReturn(new Organization());
    provider = new DavinciDataExportProvider(FhirContext.forR4Cached(), daoRegistry, jobCoordinator, null, payerResolver,
        null);
  }

  private BaseServerResponseException kickOff(Map<String, Object> claims, Parameters body) {
    ServletRequestDetails request = mock(ServletRequestDetails.class);
    Map<Object, Object> userData = new HashMap<>();
    if (claims != null) {
      userData.put(BearerTokenInterceptor.CLAIMS_KEY, claims);
    }
    when(request.getUserData()).thenReturn(userData);
    when(request.getServerBaseForRequest()).thenReturn("http://a.example/fhir");
    when(request.getParameters()).thenReturn(Map.of());
    when(request.getResource()).thenReturn(body);
    return assertThrows(BaseServerResponseException.class, () -> provider.davinciDataExport(new IdType("Group/g1"), request));
  }

  private static Map<String, Object> token(String organizationId, String scope) {
    Map<String, Object> claims = new HashMap<>();
    claims.put("organization_id", organizationId);
    claims.put("scope", scope);
    return claims;
  }

  private static Parameters body(String... typeAndFilter) {
    Parameters body = new Parameters();
    body.addParameter("exportType", new StringType("hl7.fhir.us.davinci-pdex#provider-download"));
    if (typeAndFilter.length > 0 && typeAndFilter[0] != null) {
      body.addParameter("_type", new StringType(typeAndFilter[0]));
    }
    if (typeAndFilter.length > 1) {
      body.addParameter("_typeFilter", new StringType(typeAndFilter[1]));
    }
    return body;
  }

  @Test
  void groupOfAnotherOwnerIsForbidden() {
    assertTrue(kickOff(token("urn:org:b", "system/*.rs"), body()) instanceof ForbiddenOperationException);
    assertTrue(kickOff(token(null, "system/*.rs"), body()) instanceof ForbiddenOperationException);
  }

  @Test
  void typeThatTheTokenDoesNotCoverIsForbiddenAndNamed() {
    BaseServerResponseException e = kickOff(token("urn:org:a", "system/Group.rs system/Patient.rs"),
        body("Patient,Observation,Unknown"));
    assertEquals(403, e.getStatusCode());
    assertTrue(e.getMessage().contains("Observation, Unknown"), e.getMessage());

    e = kickOff(token("urn:org:a", "system/Group.rs system/Patient.rs"), body(null, "Condition?clinical-status=active"));
    assertEquals(403, e.getStatusCode());
    assertTrue(e.getMessage().contains("Condition"), e.getMessage());
  }

  @Test
  void tokenThatCoversNoTypeOfTheExportIsForbidden() {
    assertEquals(403, kickOff(token("urn:org:a", "system/Group.s system/Consent.rs"), body()).getStatusCode());
  }

  @Test
  void coveredRequestGoesOnToTheChecksOfTheRequest() {
    assertTrue(kickOff(token("urn:org:a", "system/Group.rs system/Patient.rs"), body("Patient"))
        instanceof InvalidRequestException);
    assertTrue(kickOff(token("urn:org:a", "system/Group.rs"), body()) instanceof InvalidRequestException);
  }

  @Test
  void requestWithNoClaimsHasNoOwnerOrTypeCheck() {
    group.getIdentifier().clear();
    assertTrue(kickOff(null, body("Observation")) instanceof InvalidRequestException);
  }

  /** Starts the job with a valid Group and returns the parameters that the job would get. */
  private DavinciDataExportJobParameters started(Map<String, Object> claims, Parameters body) {
    group.getMeta().addProfile(ProviderMatchGroups.MATCH_PROFILE);
    group.setManagingEntity(new Reference("Organization/payer-a"));
    ArgumentCaptor<JobInstanceStartRequest> start = ArgumentCaptor.forClass(JobInstanceStartRequest.class);
    when(jobCoordinator.startInstance(any(RequestDetails.class), start.capture()))
        .thenThrow(new InternalErrorException("started"));
    assertEquals("started", kickOff(claims, body).getMessage());
    return start.getValue().getParameters(DavinciDataExportJobParameters.class);
  }

  @Test
  void jobGetsTheOwnerAndTheCoveredTypes() {
    DavinciDataExportJobParameters parameters = started(token("urn:org:a", "system/Group.rs system/Patient.rs"), body());
    assertEquals("urn:org:a", parameters.getOwner());
    assertEquals(List.of("Patient", "Group"), parameters.getResourceTypes());
  }

  @Test
  void jobOfARequestWithNoClaimsHasNoOwnerAndAllTypes() {
    DavinciDataExportJobParameters parameters = started(null, body());
    assertNull(parameters.getOwner());
    assertEquals(DavinciDataExportRequest.ALL_TYPES, parameters.getResourceTypes());
  }

  @Test
  void requestWithNoClaimsChecksTheExportTypeBeforeTheTypes() {
    Parameters body = new Parameters();
    body.addParameter("_type", new Reference("Patient/x"));
    BaseServerResponseException e = kickOff(null, body);
    assertTrue(e.getMessage().startsWith("exportType: the parameter is required"), e.getMessage());
  }

  @Test
  void typeThatTheTokenDoesNotCoverIsForbiddenBeforeABadExportType() {
    Parameters body = new Parameters();
    body.addParameter("exportType", new StringType("other"));
    body.addParameter("_type", new StringType("Observation"));
    assertEquals(403, kickOff(token("urn:org:a", "system/Group.rs system/Patient.rs"), body).getStatusCode());
  }

  @Test
  void blankTypeNameWithANarrowTokenGetsTheCheckOfTheRequest() {
    BaseServerResponseException e = kickOff(token("urn:org:a", "system/Group.rs system/Patient.rs"), body(",Patient"));
    assertEquals(400, e.getStatusCode());
    assertTrue(e.getMessage().startsWith("_type: ''"), e.getMessage());
  }

}
