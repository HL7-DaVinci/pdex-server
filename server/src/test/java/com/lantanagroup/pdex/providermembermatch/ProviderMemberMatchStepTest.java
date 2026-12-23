package com.lantanagroup.pdex.providermembermatch;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.function.Consumer;
import java.util.Map;

import org.hl7.fhir.instance.model.api.IIdType;
import org.hl7.fhir.r4.model.Binary;
import org.hl7.fhir.r4.model.Consent;
import org.hl7.fhir.r4.model.Coverage;
import org.hl7.fhir.r4.model.DateTimeType;
import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.IdType;
import org.hl7.fhir.r4.model.Identifier;
import org.hl7.fhir.r4.model.OperationOutcome;
import org.hl7.fhir.r4.model.Organization;
import org.hl7.fhir.r4.model.Parameters;
import org.hl7.fhir.r4.model.Patient;
import org.hl7.fhir.r4.model.Reference;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;

import com.lantanagroup.pdex.auth.BearerTokenInterceptor;
import com.lantanagroup.pdex.common.PayerResolver;
import com.lantanagroup.pdex.common.ProviderAccessOwner;

import ca.uhn.fhir.batch2.api.IJobCoordinator;
import ca.uhn.fhir.batch2.api.IJobDataSink;
import ca.uhn.fhir.batch2.api.IJobStepExecutionServices;
import ca.uhn.fhir.batch2.api.JobExecutionFailedException;
import ca.uhn.fhir.batch2.api.StepExecutionDetails;
import ca.uhn.fhir.batch2.api.VoidModel;
import ca.uhn.fhir.batch2.jobs.export.models.BulkExportBinaryFileId;
import ca.uhn.fhir.batch2.model.JobInstance;
import ca.uhn.fhir.batch2.model.JobInstanceStartRequest;
import ca.uhn.fhir.batch2.model.WorkChunk;
import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.api.dao.IFhirResourceDao;
import ca.uhn.fhir.jpa.api.model.DaoMethodOutcome;
import ca.uhn.fhir.jpa.searchparam.SearchParameterMap;
import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.server.SimpleBundleProvider;
import ca.uhn.fhir.rest.server.exceptions.ForbiddenOperationException;
import ca.uhn.fhir.rest.server.servlet.ServletRequestDetails;

class ProviderMemberMatchStepTest {

  private final FhirContext ctx = FhirContext.forR4Cached();

  @Test
  @SuppressWarnings("unchecked")
  void groupCreateFailureFailsTheJob() throws Exception {
    IFhirResourceDao<Group> groupDao = mock(IFhirResourceDao.class);
    when(groupDao.create(any(Group.class), any(RequestDetails.class))).thenThrow(new IllegalStateException("database down"));
    DaoRegistry daoRegistry = mock(DaoRegistry.class);
    doReturn(groupDao).when(daoRegistry).getResourceDao(Group.class);
    IJobCoordinator jobCoordinator = mock(IJobCoordinator.class);
    when(jobCoordinator.getInstance("job-1")).thenReturn(new JobInstance());

    ProviderMemberMatchStep step = new ProviderMemberMatchStep();
    ReflectionTestUtils.setField(step, "fhirContext", ctx);
    ReflectionTestUtils.setField(step, "daoRegistry", daoRegistry);
    ReflectionTestUtils.setField(step, "jobCoordinator", jobCoordinator);

    ProviderMemberMatchJobParameters parameters = new ProviderMemberMatchJobParameters();
    parameters.setRequestParameters(ctx.newJsonParser().encodeResourceToString(oneMember()));
    parameters.setRequestDate(new Date());
    JobInstance instance = new JobInstance();
    instance.setInstanceId("job-1");
    StepExecutionDetails<ProviderMemberMatchJobParameters, VoidModel> details = new StepExecutionDetails<>(
        parameters, null, instance, new WorkChunk().setId("chunk-1"), mock(IJobStepExecutionServices.class));

    JobExecutionFailedException e = assertThrows(JobExecutionFailedException.class,
        () -> step.run(details, mock(IJobDataSink.class)));
    assertTrue(e.getMessage().startsWith("Provider member match: IllegalStateException: database down"), e.getMessage());
  }

  @Test
  void cancelledJobStoresNoGroupAndNoFileAndAcceptsNothing() throws Exception {
    Run run = new Run(oneMember(), null, true, null, true);

    verifyNoInteractions(run.groupDao, run.binaryDao, run.sink);
  }

  @Test
  void failedEvaluationFailsTheJob() throws Exception {
    Parameters request = oneMember();
    Patient submitted = (Patient) request.getParameterFirstRep().getPart().stream()
        .filter(p -> "MemberPatient".equals(p.getName())).findFirst().orElseThrow().getResource();

    JobExecutionFailedException e = assertThrows(JobExecutionFailedException.class,
        () -> new Run(request, null, true, daoRegistry -> {
          optedOutMember(daoRegistry, submitted);
          when(daoRegistry.getResourceDao(Consent.class).search(any(SearchParameterMap.class), any(RequestDetails.class)))
              .thenThrow(new IllegalStateException("The Consent search reached the limit"));
        }));
    assertTrue(e.getMessage().contains("MemberBundle[1] (member id LHP-204817): IllegalStateException: "
        + "The Consent search reached the limit"), e.getMessage());
  }

  @Test
  void payorThatNamesNoPayerIsOnEachGroupWithoutItsReference() throws Exception {
    Reference displayOnly = new Reference().setDisplay("Lakeshore Health Plan");
    Reference withIdentifier = new Reference("Organization/provider-a")
        .setIdentifier(new Identifier().setSystem("http://hl7.org/fhir/sid/us-npi").setValue("1999900016"));
    for (Reference sent : List.of(displayOnly, withIdentifier)) {
      Parameters request = oneMember();
      Coverage coverage = (Coverage) request.getParameterFirstRep().getPart().stream()
          .filter(p -> "CoverageToMatch".equals(p.getName())).findFirst().orElseThrow().getResource();
      coverage.setPayor(new ArrayList<>(List.of(sent)));

      for (Group group : new Run(request, null).groups()) {
        assertNull(group.getManagingEntity().getReference());
        assertEquals(sent.getDisplay(), group.getManagingEntity().getDisplay());
        assertEquals(sent.getIdentifier().getValue(), group.getManagingEntity().getIdentifier().getValue());
      }
    }
  }

  @Test
  void ownerGoesOnEachGroupAndEachFileGetsTheOwnerAndTypeLabels() throws Exception {
    Run run = new Run(oneMember(), "urn:org:a");

    for (Group group : run.groups()) {
      assertTrue(ProviderAccessOwner.holdsOwner(group, "urn:org:a"));
    }
    List<Binary> files = run.files();
    assertEquals(3, files.size());
    for (Binary file : files) {
      assertEquals("urn:org:a", ProviderAccessOwner.ownerLabel(file));
      assertEquals("Group", ProviderAccessOwner.typeLabel(file));
    }
  }

  @Test
  void eachNotMatchedMemberGetsAReasonInRequestOrder() throws Exception {
    Parameters request = fixture();
    // A parameter that is not a MemberBundle shifts the expression index but not the MemberBundle number.
    request.getParameter().add(1, new Parameters.ParametersParameterComponent().setName("other"));
    Run run = new Run(request, null);

    assertEquals(List.of("Group", "Parameters", "OperationOutcome"), run.acceptedTypes());
    List<OperationOutcome> reasons = run.reasons();
    assertEquals(4, reasons.size());
    OperationOutcome.OperationOutcomeIssueComponent first = reasons.get(0).getIssueFirstRep();
    assertEquals(OperationOutcome.IssueSeverity.INFORMATION, first.getSeverity());
    assertEquals(OperationOutcome.IssueType.NOTFOUND, first.getCode());
    assertEquals("MemberBundle 1 (member id LHP-204817): no member names a payer Organization of this server",
        first.getDiagnostics());
    assertEquals(List.of("Parameters.parameter[0]"),
        first.getExpression().stream().map(e -> e.getValue()).toList());
    assertEquals(List.of("Parameters.parameter[0]", "Parameters.parameter[2]", "Parameters.parameter[3]",
        "Parameters.parameter[4]"), reasons.stream().map(r -> r.getIssueFirstRep().getExpression().get(0).getValue()).toList());
    assertTrue(reasons.get(1).getIssueFirstRep().getDiagnostics().startsWith("MemberBundle 2 (member id LHP-318642): "));
  }

  @Test
  void consentConstrainedMemberGetsNoReason() throws Exception {
    Parameters request = fixture();
    request.getParameter().subList(2, request.getParameter().size()).clear();
    Coverage second = (Coverage) request.getParameter().get(1).getPart().stream()
        .filter(p -> "CoverageToMatch".equals(p.getName())).findFirst().orElseThrow().getResource();
    second.setPayor(new ArrayList<>(List.of(new Reference().setDisplay("Other plan"))));
    Patient submitted = (Patient) request.getParameterFirstRep().getPart().stream()
        .filter(p -> "MemberPatient".equals(p.getName())).findFirst().orElseThrow().getResource();

    Run run = new Run(request, null, true, daoRegistry -> optedOutMember(daoRegistry, submitted));

    List<OperationOutcome> reasons = run.reasons();
    assertEquals(1, reasons.size());
    assertEquals("Parameters.parameter[1]", reasons.get(0).getIssueFirstRep().getExpression().get(0).getValue());
    assertTrue(reasons.get(0).getIssueFirstRep().getDiagnostics()
        .endsWith("the payor is not the payer of the request"), reasons.get(0).getIssueFirstRep().getDiagnostics());
    assertEquals(List.of("Group", "Parameters"),
        new Run(oneMember(), null, true, daoRegistry -> optedOutMember(daoRegistry, submitted)).acceptedTypes());
  }

  /** The first member of the fixture is the stored Patient p1, and p1 has a provider-access deny for payer-a. */
  @SuppressWarnings("unchecked")
  private static void optedOutMember(DaoRegistry daoRegistry, Patient submitted) {
    Organization payer = new Organization();
    payer.setId("Organization/payer-a");
    payer.addType().addCoding().setSystem("http://terminology.hl7.org/CodeSystem/organization-type").setCode("pay");
    IFhirResourceDao<Organization> organizationDao = mock(IFhirResourceDao.class);
    when(organizationDao.read(any(IIdType.class), any(RequestDetails.class))).thenReturn(payer);
    when(organizationDao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
        .thenReturn(new SimpleBundleProvider(List.of(payer)));

    Coverage stored = new Coverage();
    stored.setStatus(Coverage.CoverageStatus.ACTIVE);
    stored.addPayor(new Reference("Organization/payer-a"));
    stored.setBeneficiary(new Reference("Patient/p1"));
    IFhirResourceDao<Coverage> coverageDao = mock(IFhirResourceDao.class);
    when(coverageDao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
        .thenReturn(new SimpleBundleProvider(List.of(stored)));

    Patient storedPatient = submitted.copy();
    storedPatient.setId("Patient/p1");
    IFhirResourceDao<Patient> patientDao = mock(IFhirResourceDao.class);
    when(patientDao.read(any(IIdType.class), any(RequestDetails.class))).thenReturn(storedPatient);

    Consent deny = new Consent();
    deny.setStatus(Consent.ConsentState.ACTIVE);
    deny.addCategory().addCoding()
        .setSystem("http://hl7.org/fhir/us/davinci-pdex/CodeSystem/pdex-consent-api-purpose").setCode("provider-access");
    deny.addOrganization(new Reference("Organization/payer-a"));
    deny.getProvision().setType(Consent.ConsentProvisionType.DENY).getPeriod().setStartElement(new DateTimeType("2020-01-01"));
    IFhirResourceDao<Consent> consentDao = mock(IFhirResourceDao.class);
    when(consentDao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
        .thenReturn(new SimpleBundleProvider(List.of(deny)));

    doReturn(organizationDao).when(daoRegistry).getResourceDao(Organization.class);
    doReturn(coverageDao).when(daoRegistry).getResourceDao(Coverage.class);
    doReturn(patientDao).when(daoRegistry).getResourceDao(Patient.class);
    doReturn(consentDao).when(daoRegistry).getResourceDao(Consent.class);
  }

  @Test
  void reasonsOffWritesNoReasonFile() throws Exception {
    Run run = new Run(oneMember(), null, false);

    assertEquals(List.of("Group", "Parameters"), run.acceptedTypes());
    assertEquals(2, run.files().size());
  }

  @Test
  void jobWithNoOwnerWritesNoOwnerIdentifierAndNoLabel() throws Exception {
    Run run = new Run(oneMember(), null);

    for (Group group : run.groups()) {
      assertTrue(group.getIdentifier().stream().noneMatch(i -> ProviderAccessOwner.IDENTIFIER_SYSTEM.equals(i.getSystem())));
    }
    for (Binary file : run.files()) {
      assertTrue(file.getMeta().getSecurity().isEmpty());
    }
  }

  @Test
  void attestationWithAUriIdentifierPutsNoOwnerIdentifierOnAGroup() throws Exception {
    Parameters request = oneMember();
    Consent attestation = (Consent) request.getParameterFirstRep().getPart().stream()
        .filter(p -> "Consent".equals(p.getName())).findFirst().orElseThrow().getResource();
    Identifier other = new Identifier().setSystem(ProviderAccessOwner.IDENTIFIER_SYSTEM).setValue("urn:org:b");
    attestation.getOrganization().clear();
    attestation.getPerformer().clear();
    attestation.addOrganization(new Reference().setIdentifier(other));
    attestation.addPerformer(new Reference().setIdentifier(other));

    for (Group group : new Run(request, null).groups()) {
      assertTrue(group.getIdentifier().isEmpty(), group.getIdentifier().toString());
      assertTrue(group.getCharacteristic().isEmpty());
    }
    for (Group group : new Run(request, "urn:org:a").groups()) {
      assertTrue(ProviderAccessOwner.holdsOwner(group, "urn:org:a"));
      assertTrue(!ProviderAccessOwner.holdsOwner(group, "urn:org:b"));
    }
    attestation.addOrganization().getIdentifier().setSystem("http://hl7.org/fhir/sid/us-npi").setValue("1999900024");
    for (Group group : new Run(request, null).groups()) {
      assertEquals("1999900024", group.getIdentifierFirstRep().getValue());
    }
  }

  @Test
  void kickOffWithClaimsAndNoUsableOwnerIsForbidden() {
    assertForbidden(Map.of("scope", "system/Group.rs"));
    assertForbidden(Map.of("scope", "system/Group.rs", "organization_id", " "));
  }

  @Test
  void kickOffWithATokenThatCannotReadGroupIsForbidden() {
    assertForbidden(Map.of("scope", "system/Group.s system/*.cud patient/Group.rs", "organization_id", "urn:org:a"));
  }

  @Test
  void kickOffPutsTheOwnerOnTheJobOnlyForARequestWithClaims() throws Exception {
    assertEquals("urn:org:a", startedOwner(Map.of("scope", "system/Group.r", "organization_id", "urn:org:a")));
    assertNull(startedOwner(null));
  }

  private String startedOwner(Map<String, Object> claims) throws Exception {
    ServletRequestDetails request = mock(ServletRequestDetails.class);
    Map<Object, Object> userData = new HashMap<>();
    if (claims != null) {
      userData.put(BearerTokenInterceptor.CLAIMS_KEY, claims);
    }
    when(request.getUserData()).thenReturn(userData);
    when(request.getServerBaseForRequest()).thenReturn("http://a.example/fhir");
    when(request.getResource()).thenReturn(oneMember());
    IJobCoordinator jobCoordinator = mock(IJobCoordinator.class);
    ArgumentCaptor<JobInstanceStartRequest> start = ArgumentCaptor.forClass(JobInstanceStartRequest.class);
    when(jobCoordinator.startInstance(any(RequestDetails.class), start.capture()))
        .thenThrow(new IllegalStateException("started"));
    ProviderMemberMatchProvider provider =
        new ProviderMemberMatchProvider(ctx, jobCoordinator, null, mock(PayerResolver.class));

    assertThrows(IllegalStateException.class,
        () -> provider.providerMemberMatch(oneMember().getParameter(), request));
    return start.getValue().getParameters(ProviderMemberMatchJobParameters.class).getOwner();
  }

  private static void assertForbidden(Map<String, Object> claims) {
    ServletRequestDetails request = new ServletRequestDetails();
    request.getUserData().put(BearerTokenInterceptor.CLAIMS_KEY, claims);
    ProviderMemberMatchProvider provider = new ProviderMemberMatchProvider(null, null, null, null);
    assertThrows(ForbiddenOperationException.class, () -> provider.providerMemberMatch(List.of(), request));
  }

  /** One run of the step with no payer of this server, so each member is not matched. */
  private class Run {

    private final IFhirResourceDao<Group> groupDao;
    private final IFhirResourceDao<Binary> binaryDao;
    private final IJobDataSink<BulkExportBinaryFileId> sink;

    Run(Parameters request, String owner) {
      this(request, owner, true);
    }

    Run(Parameters request, String owner, boolean reasonsEnabled) {
      this(request, owner, reasonsEnabled, null);
    }

    Run(Parameters request, String owner, boolean reasonsEnabled, Consumer<DaoRegistry> payerDaos) {
      this(request, owner, reasonsEnabled, payerDaos, false);
    }

    /** payerDaos, when given, adds the reads of the payer payer-a, and the job then has that payer. */
    @SuppressWarnings("unchecked")
    Run(Parameters request, String owner, boolean reasonsEnabled, Consumer<DaoRegistry> payerDaos, boolean cancelled) {
      groupDao = mock(IFhirResourceDao.class);
      DaoMethodOutcome createdGroup = new DaoMethodOutcome();
      createdGroup.setId(new IdType("Group/1/_history/1"));
      when(groupDao.create(any(Group.class), any(RequestDetails.class))).thenReturn(createdGroup);
      binaryDao = mock(IFhirResourceDao.class);
      DaoMethodOutcome createdBinary = new DaoMethodOutcome();
      createdBinary.setId(new IdType("Binary/1/_history/1"));
      when(binaryDao.create(any(Binary.class), any(RequestDetails.class))).thenReturn(createdBinary);
      DaoRegistry daoRegistry = mock(DaoRegistry.class);
      doReturn(groupDao).when(daoRegistry).getResourceDao(Group.class);
      doReturn(binaryDao).when(daoRegistry).getResourceDao(Binary.class);
      if (payerDaos != null) {
        payerDaos.accept(daoRegistry);
      }
      IJobCoordinator jobCoordinator = mock(IJobCoordinator.class);
      JobInstance stored = new JobInstance();
      stored.setCancelled(cancelled);
      when(jobCoordinator.getInstance("job-1")).thenReturn(stored);

      ProviderMemberMatchStep step = new ProviderMemberMatchStep();
      ReflectionTestUtils.setField(step, "fhirContext", ctx);
      ReflectionTestUtils.setField(step, "daoRegistry", daoRegistry);
      ReflectionTestUtils.setField(step, "jobCoordinator", jobCoordinator);
      ReflectionTestUtils.setField(step, "reasonsEnabled", reasonsEnabled);
      sink = mock(IJobDataSink.class);

      ProviderMemberMatchJobParameters parameters = new ProviderMemberMatchJobParameters();
      parameters.setRequestParameters(ctx.newJsonParser().encodeResourceToString(request));
      parameters.setRequestDate(new Date());
      parameters.setOwner(owner);
      if (payerDaos != null) {
        parameters.setPayerOrganization("Organization/payer-a");
        parameters.setServerBase("http://a.example/fhir");
      }
      JobInstance instance = new JobInstance();
      instance.setInstanceId("job-1");
      step.run(new StepExecutionDetails<>(parameters, null, instance, new WorkChunk().setId("chunk-1"),
          mock(IJobStepExecutionServices.class)), sink);
    }

    List<String> acceptedTypes() {
      ArgumentCaptor<BulkExportBinaryFileId> files = ArgumentCaptor.forClass(BulkExportBinaryFileId.class);
      verify(sink, atLeastOnce()).accept(files.capture());
      return files.getAllValues().stream().map(BulkExportBinaryFileId::getResourceType).toList();
    }

    List<OperationOutcome> reasons() {
      String ndjson = new String(files().get(2).getContent(), StandardCharsets.UTF_8);
      return ndjson.lines().map(line -> (OperationOutcome) ctx.newJsonParser().parseResource(line)).toList();
    }

    List<Group> groups() {
      ArgumentCaptor<Group> groups = ArgumentCaptor.forClass(Group.class);
      verify(groupDao, times(2)).create(groups.capture(), any(RequestDetails.class));
      return groups.getAllValues();
    }

    List<Binary> files() {
      ArgumentCaptor<Binary> files = ArgumentCaptor.forClass(Binary.class);
      verify(binaryDao, atLeastOnce()).create(files.capture(), any(RequestDetails.class));
      return files.getAllValues();
    }
  }

  private Parameters oneMember() throws Exception {
    Parameters request = fixture();
    request.getParameter().subList(1, request.getParameter().size()).clear();
    return request;
  }

  private Parameters fixture() throws Exception {
    try (InputStream in = getClass().getResourceAsStream("/provider-member-match/request.json")) {
      return (Parameters) ctx.newJsonParser().parseResource(in);
    }
  }
}
