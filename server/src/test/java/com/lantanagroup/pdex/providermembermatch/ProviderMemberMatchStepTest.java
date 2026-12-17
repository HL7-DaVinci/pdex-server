package com.lantanagroup.pdex.providermembermatch;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.InputStream;
import java.util.Date;

import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.Parameters;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import ca.uhn.fhir.batch2.api.IJobCoordinator;
import ca.uhn.fhir.batch2.api.IJobDataSink;
import ca.uhn.fhir.batch2.api.IJobStepExecutionServices;
import ca.uhn.fhir.batch2.api.JobExecutionFailedException;
import ca.uhn.fhir.batch2.api.StepExecutionDetails;
import ca.uhn.fhir.batch2.api.VoidModel;
import ca.uhn.fhir.batch2.jobs.export.models.BulkExportBinaryFileId;
import ca.uhn.fhir.batch2.model.JobInstance;
import ca.uhn.fhir.batch2.model.WorkChunk;
import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.api.dao.IFhirResourceDao;
import ca.uhn.fhir.rest.api.server.RequestDetails;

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

  private Parameters oneMember() throws Exception {
    try (InputStream in = getClass().getResourceAsStream("/provider-member-match/request.json")) {
      Parameters request = (Parameters) ctx.newJsonParser().parseResource(in);
      request.getParameter().subList(1, request.getParameter().size()).clear();
      return request;
    }
  }
}
