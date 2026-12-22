package com.lantanagroup.pdex.common;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

import org.apache.commons.lang3.StringUtils;
import org.hl7.fhir.instance.model.api.IBaseOperationOutcome;
import org.hl7.fhir.r4.model.Binary;
import org.hl7.fhir.r4.model.IdType;
import org.hl7.fhir.r4.model.InstantType;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import ca.uhn.fhir.batch2.api.IJobCoordinator;
import ca.uhn.fhir.batch2.api.IJobPersistence;
import ca.uhn.fhir.batch2.model.JobInstance;
import ca.uhn.fhir.batch2.model.StatusEnum;
import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.api.model.BulkExportJobResults;
import ca.uhn.fhir.jpa.bulk.export.model.BulkExportResponseJson;
import ca.uhn.fhir.rest.api.Constants;
import ca.uhn.fhir.rest.api.RequestTypeEnum;
import ca.uhn.fhir.rest.api.server.SystemRequestDetails;
import ca.uhn.fhir.rest.server.exceptions.ResourceGoneException;
import ca.uhn.fhir.rest.server.exceptions.ResourceNotFoundException;
import ca.uhn.fhir.rest.server.servlet.ServletRequestDetails;
import ca.uhn.fhir.util.JsonUtil;
import ca.uhn.fhir.util.OperationOutcomeUtil;

import jakarta.servlet.http.HttpServletResponse;

/** GET and DELETE answers of a status operation for jobs of one batch2 job definition. */
public class AsyncJobStatus {

  private static final Logger logger = LoggerFactory.getLogger(AsyncJobStatus.class);

  private final FhirContext ctx;
  private final DaoRegistry daoRegistry;
  private final IJobCoordinator jobCoordinator;
  private final IJobPersistence jobPersistence;
  private final boolean requiresAccessToken;

  public AsyncJobStatus(FhirContext ctx, DaoRegistry daoRegistry, IJobCoordinator jobCoordinator,
      IJobPersistence jobPersistence, boolean requiresAccessToken) {
    this.ctx = ctx;
    this.daoRegistry = daoRegistry;
    this.jobCoordinator = jobCoordinator;
    this.jobPersistence = jobPersistence;
    this.requiresAccessToken = requiresAccessToken;
  }

  /** The owner value of a job, or null for a job made with no claims, and the resource types of its files. */
  public record JobAccess(String owner, List<String> resourceTypes) {
  }

  public void respond(ServletRequestDetails details, String jobId, String jobDefinitionId,
      Function<JobInstance, JobAccess> accessOf) throws IOException {
    HttpServletResponse response = details.getServletResponse();
    details.getServer().addHeadersToResponse(response);

    JobInstance info = jobCoordinator.getInstance(jobId);
    // A job id of another operation is reported as unknown so that this URL cannot read or cancel it.
    if (!jobDefinitionId.equals(info.getJobDefinitionId())
        || info.isCancelled() || info.getStatus() == StatusEnum.CANCELLED) {
      throw unknown(jobId);
    }
    ProviderAccessOwner access = ProviderAccessOwner.of(details);
    if (access != null) {
      checkAccess(access, jobId, accessOf.apply(info));
    }

    if (details.getRequestType() == RequestTypeEnum.DELETE) {
      handleDelete(response, jobId, info);
      return;
    }

    switch (info.getStatus()) {
      case COMPLETED -> writeManifest(details, response, info);
      case FAILED -> {
        IBaseOperationOutcome outcome = OperationOutcomeUtil.newInstance(ctx);
        OperationOutcomeUtil.addIssue(ctx, outcome, "error", info.getErrorMessage(), null, "processing");
        writeOutcome(response, Constants.STATUS_HTTP_500_INTERNAL_ERROR, outcome);
      }
      default -> {
        response.setStatus(Constants.STATUS_HTTP_202_ACCEPTED);
        response.addHeader(Constants.HEADER_X_PROGRESS,
            "In progress - Status set to " + info.getStatus() + " at " + transitionTime(info));
        response.addHeader(Constants.HEADER_RETRY_AFTER, "2");
      }
    }
  }

  /**
   * A job of another owner, or of no owner, is unknown to a request with claims, as a job of another operation is.
   * The token must then cover each type of the files of the job.
   */
  private static void checkAccess(ProviderAccessOwner access, String jobId, JobAccess job) {
    if (job.owner() == null || !job.owner().equals(access.owner())) {
      throw unknown(jobId);
    }
    List<String> uncovered = job.resourceTypes().stream().filter(type -> !access.covers(type)).toList();
    if (!uncovered.isEmpty()) {
      throw ProviderAccessOwner.insufficientScope("The scopes of the access token do not cover these types of the job: "
          + String.join(", ", uncovered));
    }
  }

  private static ResourceNotFoundException unknown(String jobId) {
    return new ResourceNotFoundException("Job instance <" + jobId + "> is unknown or cancelled");
  }

  private void writeManifest(ServletRequestDetails details, HttpServletResponse response, JobInstance info)
      throws IOException {
    AsyncJobResults results = JsonUtil.deserialize(info.getReport(), AsyncJobResults.class);

    BulkExportResponseJson manifest = new BulkExportResponseJson();
    if (results.getTransactionTime() != null) {
      manifest.setTransactionTime(results.getTransactionTime());
    } else {
      manifest.setTransactionTime(info.getStartTime() != null ? info.getStartTime() : info.getCreateTime());
    }
    manifest.setRequiresAccessToken(requiresAccessToken);
    manifest.setRequest(results.getOriginalRequestUrl());
    String serverBase = StringUtils.removeEnd(details.getServerBaseForRequest(), "/");
    for (Map.Entry<String, List<String>> entry : results.getResourceTypeToBinaryIds().entrySet()) {
      for (String binaryId : entry.getValue()) {
        String url = serverBase + "/" + new IdType(binaryId).toUnqualifiedVersionless().getValue();
        BulkExportResponseJson.Output file = new BulkExportResponseJson.Output().setType(entry.getKey()).setUrl(url);
        if ("OperationOutcome".equals(entry.getKey())) {
          manifest.getError().add(file);
        } else {
          manifest.getOutput().add(file);
        }
      }
    }
    response.setStatus(Constants.STATUS_HTTP_200_OK);
    response.setContentType(Constants.CT_JSON);
    JsonUtil.serialize(manifest, response.getWriter());
    response.getWriter().close();
  }

  private void handleDelete(HttpServletResponse response, String jobId, JobInstance info) throws IOException {
    if (info.getStatus().isEnded()) {
      if (StringUtils.isNotEmpty(info.getReport())) {
        deleteResultBinaries(JsonUtil.deserialize(info.getReport(), AsyncJobResults.class));
      }
      jobPersistence.deleteInstanceAndChunks(jobId);
    } else {
      jobCoordinator.cancelInstance(jobId);
    }
    logger.info("Job {} removed or cancelled by a DELETE request", jobId);

    IBaseOperationOutcome outcome = OperationOutcomeUtil.newInstance(ctx);
    OperationOutcomeUtil.addIssue(ctx, outcome, "information", "Job instance <" + jobId + "> cancelled or removed",
        null, "informational");
    writeOutcome(response, Constants.STATUS_HTTP_202_ACCEPTED, outcome);
  }

  private void deleteResultBinaries(BulkExportJobResults results) {
    for (List<String> binaryIds : results.getResourceTypeToBinaryIds().values()) {
      for (String binaryId : binaryIds) {
        try {
          daoRegistry.getResourceDao(Binary.class)
              .delete(new IdType(binaryId).toUnqualifiedVersionless(), new SystemRequestDetails());
        } catch (ResourceGoneException | ResourceNotFoundException e) {
          // already removed; the job instance is still removed
        }
      }
    }
  }

  private void writeOutcome(HttpServletResponse response, int status, IBaseOperationOutcome outcome)
      throws IOException {
    response.setStatus(status);
    response.setContentType(Constants.CT_FHIR_JSON);
    ctx.newJsonParser().setPrettyPrint(true).encodeResourceToWriter(outcome, response.getWriter());
    response.getWriter().close();
  }

  private String transitionTime(JobInstance info) {
    if (info.getEndTime() != null) {
      return new InstantType(info.getEndTime()).getValueAsString();
    }
    return info.getStartTime() != null ? new InstantType(info.getStartTime()).getValueAsString() : "";
  }

}
