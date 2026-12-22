package com.lantanagroup.pdex.providermembermatch;

import java.io.IOException;
import java.util.Date;
import java.util.List;

import org.apache.commons.lang3.StringUtils;
import org.hl7.fhir.instance.model.api.IPrimitiveType;
import org.hl7.fhir.r4.model.Consent;
import org.hl7.fhir.r4.model.Coverage;
import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.Organization;
import org.hl7.fhir.r4.model.Parameters.ParametersParameterComponent;
import org.hl7.fhir.r4.model.Patient;
import org.hl7.fhir.r4.model.Resource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import com.lantanagroup.pdex.common.AsyncJobStatus;
import com.lantanagroup.pdex.common.PayerResolver;
import com.lantanagroup.pdex.common.ProviderAccessOwner;

import ca.uhn.fhir.batch2.api.IJobCoordinator;
import ca.uhn.fhir.batch2.model.JobInstanceStartRequest;
import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.batch.models.Batch2JobStartResponse;
import ca.uhn.fhir.jpa.model.util.JpaConstants;
import ca.uhn.fhir.rest.annotation.Operation;
import ca.uhn.fhir.rest.annotation.OperationParam;
import ca.uhn.fhir.rest.api.Constants;
import ca.uhn.fhir.rest.server.exceptions.InvalidRequestException;
import ca.uhn.fhir.rest.server.servlet.ServletRequestDetails;
import ca.uhn.fhir.util.UrlUtil;

import jakarta.servlet.http.HttpServletResponse;

public class ProviderMemberMatchProvider {

  public static final String OPERATION_PROVIDER_MEMBER_MATCH = "$provider-member-match";
  public static final String OPERATION_PROVIDER_MEMBER_MATCH_POLL_STATUS = "$provider-member-match-poll-status";

  private static final Logger logger = LoggerFactory.getLogger(ProviderMemberMatchProvider.class);

  private final FhirContext ctx;
  private final IJobCoordinator jobCoordinator;
  private final AsyncJobStatus asyncJobStatus;
  private final PayerResolver payerResolver;

  public ProviderMemberMatchProvider(FhirContext ctx, IJobCoordinator jobCoordinator, AsyncJobStatus asyncJobStatus,
      PayerResolver payerResolver) {
    this.ctx = ctx;
    this.jobCoordinator = jobCoordinator;
    this.asyncJobStatus = asyncJobStatus;
    this.payerResolver = payerResolver;
  }

  @Operation(name = OPERATION_PROVIDER_MEMBER_MATCH, type = Group.class, manualResponse = true)
  public void providerMemberMatch(
      @OperationParam(name = "MemberBundle", min = 0, max = OperationParam.MAX_UNLIMITED) List<ParametersParameterComponent> memberBundles,
      ServletRequestDetails theRequestDetails) {

    ProviderAccessOwner access = ProviderAccessOwner.of(theRequestDetails);
    String owner = null;
    if (access != null) {
      owner = access.requireOwner();
      // The token that starts the job must be able to poll it and read its files, which are Group files.
      if (!access.covers("Group")) {
        throw ProviderAccessOwner.insufficientScope("The scopes of the access token do not cover Group: a system scope of "
            + "Group or of * with the letter r is required to read the status and the result files of this operation");
      }
    }
    validateMemberBundles(memberBundles);
    String serverBase = StringUtils.removeEnd(theRequestDetails.getServerBaseForRequest(), "/");
    String payerOrganization = payerOfRequest(memberBundles, serverBase);

    ProviderMemberMatchJobParameters jobParameters = new ProviderMemberMatchJobParameters();
    // The whole body, because the reasons file names a member by its position in the request.
    jobParameters.setRequestParameters(ctx.newJsonParser().encodeResourceToString(theRequestDetails.getResource()));
    jobParameters.setOriginalRequestUrl(theRequestDetails.getCompleteUrl());
    jobParameters.setRequestDate(new Date());
    jobParameters.setPayerOrganization(payerOrganization);
    jobParameters.setServerBase(serverBase);
    jobParameters.setOwner(owner);

    JobInstanceStartRequest startRequest = new JobInstanceStartRequest();
    startRequest.setJobDefinitionId(ProviderMemberMatchCtx.PROVIDER_MEMBER_MATCH);
    startRequest.setParameters(jobParameters);
    Batch2JobStartResponse response = jobCoordinator.startInstance(theRequestDetails, startRequest);
    if (access == null) {
      logger.info("Started provider member match job {} for {} member bundle(s)",
          response.getInstanceId(), memberBundles.size());
    } else {
      logger.info("Started provider member match job {} for {} member bundle(s) by organization_id {} client_id {}",
          response.getInstanceId(), memberBundles.size(), access.owner(), access.clientId());
    }

    String pollLocation = UrlUtil.sanitizeHeaderValue(serverBase + "/" + OPERATION_PROVIDER_MEMBER_MATCH_POLL_STATUS
        + "?" + JpaConstants.PARAM_EXPORT_POLL_STATUS_JOB_ID + "=" + response.getInstanceId());
    HttpServletResponse servletResponse = theRequestDetails.getServletResponse();
    theRequestDetails.getServer().addHeadersToResponse(servletResponse);
    servletResponse.addHeader(Constants.HEADER_CONTENT_LOCATION, pollLocation);
    servletResponse.setStatus(Constants.STATUS_HTTP_202_ACCEPTED);
  }

  @Operation(name = OPERATION_PROVIDER_MEMBER_MATCH_POLL_STATUS, manualResponse = true, idempotent = true, deleteEnabled = true)
  public void providerMemberMatchPollStatus(
      @OperationParam(name = JpaConstants.PARAM_EXPORT_POLL_STATUS_JOB_ID, typeName = "string", min = 1, max = 1) IPrimitiveType<String> theJobId,
      ServletRequestDetails theRequestDetails) throws IOException {
    if (theJobId == null || StringUtils.isBlank(theJobId.getValueAsString())) {
      throw new InvalidRequestException("The parameter " + JpaConstants.PARAM_EXPORT_POLL_STATUS_JOB_ID + " is required");
    }
    // The reasons file tells facts about members of the result Groups, so the Group rule covers each file.
    asyncJobStatus.respond(theRequestDetails, theJobId.getValueAsString(), ProviderMemberMatchCtx.PROVIDER_MEMBER_MATCH,
        info -> new AsyncJobStatus.JobAccess(
            info.getParameters(ProviderMemberMatchJobParameters.class).getOwner(), List.of("Group")));
  }

  private void validateMemberBundles(List<ParametersParameterComponent> memberBundles) {
    if (memberBundles == null || memberBundles.isEmpty()) {
      throw new InvalidRequestException("At least one MemberBundle parameter is required");
    }
    int index = 0;
    for (ParametersParameterComponent memberBundle : memberBundles) {
      index++;
      requirePart(memberBundle, "MemberPatient", Patient.class, index);
      Coverage coverage = (Coverage) requirePart(memberBundle, "CoverageToMatch", Coverage.class, index);
      requirePart(memberBundle, "Consent", Consent.class, index);
      if (!coverage.hasPayor()) {
        throw new InvalidRequestException(String.format("MemberBundle[%d] part 'CoverageToMatch' has no payor", index));
      }
    }
  }

  /**
   * The relative reference of the payer Organization that the first member, in request order, names in
   * CoverageToMatch.payor. Null when no member names a payer Organization of this server.
   */
  private String payerOfRequest(List<ParametersParameterComponent> memberBundles, String serverBase) {
    for (ParametersParameterComponent memberBundle : memberBundles) {
      Coverage coverage = (Coverage) memberBundle.getPart().stream()
          .filter(p -> "CoverageToMatch".equals(p.getName()))
          .findFirst().orElseThrow().getResource();
      Organization payer = payerResolver.resolve(coverage.hasPayor() ? coverage.getPayorFirstRep() : null, serverBase);
      if (payer != null) {
        return "Organization/" + payer.getIdElement().getIdPart();
      }
    }
    return null;
  }

  private Resource requirePart(ParametersParameterComponent memberBundle, String partName,
      Class<? extends Resource> resourceType, int index) {
    ParametersParameterComponent part = memberBundle.getPart().stream()
        .filter(p -> partName.equals(p.getName()))
        .findFirst()
        .orElseThrow(() -> new InvalidRequestException(
            String.format("MemberBundle[%d] is missing required part '%s'", index, partName)));
    if (!resourceType.isInstance(part.getResource())) {
      throw new InvalidRequestException(String.format(
          "MemberBundle[%d] part '%s' must contain a %s resource", index, partName, resourceType.getSimpleName()));
    }
    return part.getResource();
  }

}
