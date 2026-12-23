package com.lantanagroup.pdex.export;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

import org.hl7.fhir.r4.model.Binary;
import org.hl7.fhir.r4.model.Consent;
import org.hl7.fhir.r4.model.DateTimeType;
import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.IdType;
import org.hl7.fhir.r4.model.Organization;
import org.hl7.fhir.r4.model.Patient;
import org.hl7.fhir.r4.model.Provenance;
import org.hl7.fhir.r4.model.Reference;
import org.hl7.fhir.r4.model.Resource;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;

import com.lantanagroup.pdex.common.AsyncJobResults;
import com.lantanagroup.pdex.common.ProviderAccessOwner;
import com.lantanagroup.pdex.export.DavinciDataExportJobParameters.PatientReference;

import ca.uhn.fhir.batch2.api.IJobCoordinator;
import ca.uhn.fhir.batch2.api.IJobDataSink;
import ca.uhn.fhir.batch2.api.IJobStepExecutionServices;
import ca.uhn.fhir.batch2.api.JobExecutionFailedException;
import ca.uhn.fhir.batch2.api.StepExecutionDetails;
import ca.uhn.fhir.batch2.api.VoidModel;
import ca.uhn.fhir.batch2.model.JobInstance;
import ca.uhn.fhir.batch2.model.WorkChunk;
import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.api.dao.IFhirResourceDao;
import ca.uhn.fhir.jpa.api.model.DaoMethodOutcome;
import ca.uhn.fhir.jpa.searchparam.SearchParameterMap;
import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.server.SimpleBundleProvider;

class DavinciDataExportStepTest {

  private final FhirContext ctx = FhirContext.forR4Cached();

  @Test
  @SuppressWarnings("unchecked")
  void cancelledJobStoresNoFileAndAcceptsNothing() {
    Fixture fixture = new Fixture(true);
    IJobDataSink<AsyncJobResults> sink = mock(IJobDataSink.class);

    fixture.step.run(fixture.details, sink);

    verify(fixture.binaryDao, never()).create(any(Binary.class), any(RequestDetails.class));
    verify(sink, never()).accept(any(AsyncJobResults.class));
  }

  @Test
  @SuppressWarnings("unchecked")
  void jobAcceptsOneResultWithTheErrorFileAndTheTransactionTime() {
    Fixture fixture = new Fixture(false);
    IJobDataSink<AsyncJobResults> sink = mock(IJobDataSink.class);

    fixture.step.run(fixture.details, sink);

    ArgumentCaptor<AsyncJobResults> results = ArgumentCaptor.forClass(AsyncJobResults.class);
    verify(sink).accept(results.capture());
    assertNotNull(results.getValue().getTransactionTime());
    assertEquals(List.of("Binary/1"), results.getValue().getResourceTypeToBinaryIds().get("OperationOutcome"));
    assertEquals(1, results.getValue().getResourceTypeToBinaryIds().size());
  }

  @Test
  @SuppressWarnings("unchecked")
  void groupWithNoPayerAtRunTimeFailsTheJob() {
    Fixture fixture = new Fixture(false, null);

    JobExecutionFailedException e = assertThrows(JobExecutionFailedException.class,
        () -> fixture.step.run(fixture.details, mock(IJobDataSink.class)));
    assertTrue(e.getMessage().startsWith("Group/g1: "), e.getMessage());
  }

  @Test
  @SuppressWarnings("unchecked")
  void denyThatNamesThePayerByTheFullUrlOfThisServerSuppressesTheMember() {
    String base = "http://a.example/fhir";
    Fixture fixture = new Fixture(false, new Reference(base + "/Organization/payer-a"));
    fixture.details.getParameters().setServerBase(base);
    fixture.group.addMember().setEntity(new Reference("Patient/x"));
    Consent deny = new Consent();
    deny.setStatus(Consent.ConsentState.ACTIVE);
    deny.addCategory().addCoding()
        .setSystem("http://hl7.org/fhir/us/davinci-pdex/CodeSystem/pdex-consent-api-purpose").setCode("provider-access");
    deny.addOrganization(new Reference(base + "/Organization/payer-a"));
    deny.getProvision().setType(Consent.ConsentProvisionType.DENY);
    deny.getProvision().getPeriod().setStartElement(new DateTimeType("2020-01-01T00:00:00Z"));
    IFhirResourceDao<Consent> consentDao = mock(IFhirResourceDao.class);
    when(consentDao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
        .thenReturn(new SimpleBundleProvider(List.of(deny)));
    doReturn(consentDao).when(fixture.daoRegistry).getResourceDao(Consent.class);
    IJobDataSink<AsyncJobResults> sink = mock(IJobDataSink.class);

    fixture.step.run(fixture.details, sink);

    ArgumentCaptor<AsyncJobResults> results = ArgumentCaptor.forClass(AsyncJobResults.class);
    verify(sink).accept(results.capture());
    assertEquals(List.of("OperationOutcome"), List.copyOf(results.getValue().getResourceTypeToBinaryIds().keySet()));
    ArgumentCaptor<Binary> file = ArgumentCaptor.forClass(Binary.class);
    verify(fixture.binaryDao).create(file.capture(), any(RequestDetails.class));
    String ndjson = new String(file.getValue().getContent(), StandardCharsets.UTF_8);
    assertTrue(ndjson.contains("No data of Patient/x"), ndjson);
  }

  @Test
  void ownerLabelIsOnEachFileAndTheTypeLabelOnEachFileWithMemberData() {
    Map<String, Binary> files = runWithMember("urn:org:a", List.of("Patient"), false);

    assertEquals(List.of("Patient", "Provenance"), List.copyOf(files.keySet()));
    assertEquals("urn:org:a", ProviderAccessOwner.ownerLabel(files.get("Patient")));
    assertEquals("Patient", ProviderAccessOwner.typeLabel(files.get("Patient")));
    // The Provenance file holds only the Transmitter record.
    assertEquals("urn:org:a", ProviderAccessOwner.ownerLabel(files.get("Provenance")));
    assertNull(ProviderAccessOwner.typeLabel(files.get("Provenance")));
  }

  @Test
  void provenanceFileWithAStoredRecordGetsTheTypeLabel() {
    Map<String, Binary> files = runWithMember("urn:org:a", List.of("Patient", "Provenance"), true);

    assertEquals("Provenance", ProviderAccessOwner.typeLabel(files.get("Provenance")));
    String ndjson = new String(files.get("Provenance").getContent(), StandardCharsets.UTF_8);
    assertTrue(ndjson.contains("Provenance/stored"), ndjson);
  }

  @Test
  void errorFileGetsOnlyTheOwnerLabel() {
    Fixture fixture = new Fixture(false);
    fixture.details.getParameters().setOwner("urn:org:a");

    fixture.step.run(fixture.details, mock(IJobDataSink.class));

    ArgumentCaptor<Binary> file = ArgumentCaptor.forClass(Binary.class);
    verify(fixture.binaryDao).create(file.capture(), any(RequestDetails.class));
    assertEquals("urn:org:a", ProviderAccessOwner.ownerLabel(file.getValue()));
    assertNull(ProviderAccessOwner.typeLabel(file.getValue()));
  }

  @Test
  void jobWithNoOwnerWritesNoLabel() {
    for (Binary file : runWithMember(null, List.of("Patient", "Provenance"), true).values()) {
      assertTrue(file.getMeta().getSecurity().isEmpty());
    }
  }

  @Test
  void recordChangedAtTheSinceOrTheUntilTimeIsLeftOut() {
    Date changed = new Date(System.currentTimeMillis() - 60_000);
    Date before = new Date(changed.getTime() - 1);
    Date after = new Date(changed.getTime() + 1);

    assertTrue(exportsThePatient(changed, p -> p.setSince(before)));
    assertFalse(exportsThePatient(changed, p -> p.setSince(changed)));
    assertTrue(exportsThePatient(changed, p -> p.setUntil(after)));
    assertFalse(exportsThePatient(changed, p -> p.setUntil(changed)));
  }

  @SuppressWarnings("unchecked")
  private boolean exportsThePatient(Date changed, Consumer<DavinciDataExportJobParameters> limit) {
    Fixture fixture = memberFixture(changed);
    limit.accept(fixture.details.getParameters());
    IJobDataSink<AsyncJobResults> sink = mock(IJobDataSink.class);

    fixture.step.run(fixture.details, sink);

    ArgumentCaptor<AsyncJobResults> results = ArgumentCaptor.forClass(AsyncJobResults.class);
    verify(sink).accept(results.capture());
    return results.getValue().getResourceTypeToBinaryIds().containsKey("Patient");
  }

  @Test
  @SuppressWarnings("unchecked")
  void searchThatReachesTheLimitFailsTheJob() {
    Fixture fixture = memberFixture(new Date(0));
    when(fixture.daoRegistry.getResourceDao("Patient").search(any(SearchParameterMap.class), any(RequestDetails.class)))
        .thenReturn(new SimpleBundleProvider(Collections.nCopies(DavinciDataExportStep.SEARCH_LIMIT, new Patient())));

    JobExecutionFailedException e = assertThrows(JobExecutionFailedException.class,
        () -> fixture.step.run(fixture.details, mock(IJobDataSink.class)));
    assertTrue(e.getMessage().contains("The search reached the limit of 1000"), e.getMessage());
  }

  @Test
  @SuppressWarnings("unchecked")
  void inactiveMemberIsLeftOutOfTheRecordsAndOfTheGroup() {
    Fixture fixture = memberFixture(new Date(0));
    fixture.details.getParameters().setResourceTypes(List.of("Patient", "Group"));
    fixture.group.getMeta().setLastUpdated(new Date(0));
    fixture.group.getMemberFirstRep().setInactive(true);

    fixture.step.run(fixture.details, mock(IJobDataSink.class));
    verify(fixture.binaryDao, never()).create(any(Binary.class), any(RequestDetails.class));

    // With a second, active entry the patient is permitted, so only the inactive flag keeps the first entry out.
    fixture.group.addMember().setEntity(new Reference("Patient/x"));
    fixture.step.run(fixture.details, mock(IJobDataSink.class));
    ArgumentCaptor<Binary> files = ArgumentCaptor.forClass(Binary.class);
    verify(fixture.binaryDao, atLeastOnce()).create(files.capture(), any(RequestDetails.class));
    String ndjson = new String(files.getAllValues().get(1).getContent(), StandardCharsets.UTF_8);
    assertEquals(1, ctx.newJsonParser().parseResource(Group.class, ndjson).getMember().size());
  }

  /** An export of the type Patient for one permitted member, Patient/x, whose record changed at this time. */
  @SuppressWarnings("unchecked")
  private Fixture memberFixture(Date changed) {
    Fixture fixture = new Fixture(false);
    fixture.group.addMember().setEntity(new Reference("Patient/x"));
    DavinciDataExportJobParameters parameters = fixture.details.getParameters();
    parameters.setServerBase("http://a.example/fhir");
    parameters.setPatients(null);
    parameters.setResourceTypes(List.of("Patient"));

    IFhirResourceDao<Resource> empty = mock(IFhirResourceDao.class);
    when(empty.search(any(SearchParameterMap.class), any(RequestDetails.class))).thenReturn(new SimpleBundleProvider(List.of()));
    doReturn(empty).when(fixture.daoRegistry).getResourceDao(anyString());
    doReturn(empty).when(fixture.daoRegistry).getResourceDao(Consent.class);
    Patient patient = new Patient();
    patient.setId("Patient/x");
    patient.getMeta().setLastUpdated(changed);
    IFhirResourceDao<Resource> patientDao = mock(IFhirResourceDao.class);
    when(patientDao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
        .thenReturn(new SimpleBundleProvider(List.of(patient)));
    doReturn(patientDao).when(fixture.daoRegistry).getResourceDao("Patient");
    return fixture;
  }

  /** Runs the export of one permitted member, Patient/x, and returns each stored file by the type of its records. */
  @SuppressWarnings("unchecked")
  private Map<String, Binary> runWithMember(String owner, List<String> types, boolean storedProvenance) {
    Date past = new Date(System.currentTimeMillis() - 60_000);
    Fixture fixture = memberFixture(past);
    fixture.details.getParameters().setResourceTypes(types);
    fixture.details.getParameters().setOwner(owner);
    if (storedProvenance) {
      Provenance provenance = new Provenance();
      provenance.setId("Provenance/stored");
      provenance.getMeta().setLastUpdated(past);
      provenance.addTarget(new Reference("Patient/x"));
      IFhirResourceDao<Resource> provenanceDao = mock(IFhirResourceDao.class);
      when(provenanceDao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
          .thenReturn(new SimpleBundleProvider(List.of(provenance)));
      doReturn(provenanceDao).when(fixture.daoRegistry).getResourceDao("Provenance");
    }

    fixture.step.run(fixture.details, mock(IJobDataSink.class));

    ArgumentCaptor<Binary> stored = ArgumentCaptor.forClass(Binary.class);
    verify(fixture.binaryDao, atLeastOnce()).create(stored.capture(), any(RequestDetails.class));
    Map<String, Binary> files = new LinkedHashMap<>();
    for (Binary file : stored.getAllValues()) {
      String ndjson = new String(file.getContent(), StandardCharsets.UTF_8);
      files.put(ctx.newJsonParser().parseResource(ndjson.lines().findFirst().orElseThrow()).fhirType(), file);
    }
    return files;
  }

  /** A Group with no member and a request that names a non-member, so the only file is the error file. */
  private class Fixture {

    final DavinciDataExportStep step = new DavinciDataExportStep();
    final IFhirResourceDao<Binary> binaryDao;
    final Group group = new Group();
    final DaoRegistry daoRegistry = mock(DaoRegistry.class);
    final StepExecutionDetails<DavinciDataExportJobParameters, VoidModel> details;

    @SuppressWarnings("unchecked")
    Fixture(boolean cancelled) {
      this(cancelled, new Reference("Organization/payer-a"));
    }

    @SuppressWarnings("unchecked")
    Fixture(boolean cancelled, Reference managingEntity) {
      IFhirResourceDao<Group> groupDao = mock(IFhirResourceDao.class);
      group.setId("Group/g1");
      group.setManagingEntity(managingEntity);
      when(groupDao.read(any(IdType.class), any(RequestDetails.class))).thenReturn(group);
      IFhirResourceDao<Organization> organizationDao = mock(IFhirResourceDao.class);
      Organization payer = new Organization();
      payer.setId("Organization/payer-a");
      payer.addType().addCoding().setSystem("http://terminology.hl7.org/CodeSystem/organization-type").setCode("pay");
      when(organizationDao.read(any(IdType.class), any(RequestDetails.class))).thenReturn(payer);
      binaryDao = mock(IFhirResourceDao.class);
      DaoMethodOutcome created = new DaoMethodOutcome();
      created.setId(new IdType("Binary/1/_history/1"));
      when(binaryDao.create(any(Binary.class), any(RequestDetails.class))).thenReturn(created);
      doReturn(groupDao).when(daoRegistry).getResourceDao(Group.class);
      doReturn(organizationDao).when(daoRegistry).getResourceDao(Organization.class);
      doReturn(binaryDao).when(daoRegistry).getResourceDao(Binary.class);
      IJobCoordinator jobCoordinator = mock(IJobCoordinator.class);
      JobInstance stored = new JobInstance();
      stored.setCancelled(cancelled);
      when(jobCoordinator.getInstance("job-1")).thenReturn(stored);

      ReflectionTestUtils.setField(step, "fhirContext", ctx);
      ReflectionTestUtils.setField(step, "daoRegistry", daoRegistry);
      ReflectionTestUtils.setField(step, "jobCoordinator", jobCoordinator);

      DavinciDataExportJobParameters parameters = new DavinciDataExportJobParameters();
      parameters.setGroupId("Group/g1");
      parameters.setResourceTypes(DavinciDataExportRequest.ALL_TYPES);
      parameters.setTypeFilters(List.of());
      parameters.setPatients(List.of(new PatientReference("Patient/x", "Patient/x")));
      JobInstance instance = new JobInstance();
      instance.setInstanceId("job-1");
      details = new StepExecutionDetails<>(parameters, null, instance, new WorkChunk().setId("chunk-1"),
          mock(IJobStepExecutionServices.class));
    }
  }

}
