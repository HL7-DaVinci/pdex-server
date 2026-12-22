package com.lantanagroup.pdex.export;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.apache.commons.lang3.StringUtils;
import org.hl7.fhir.instance.model.api.IBaseResource;
import org.hl7.fhir.instance.model.api.IIdType;
import org.hl7.fhir.instance.model.api.IPrimitiveType;
import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.InstantType;
import org.hl7.fhir.r4.model.Organization;
import org.hl7.fhir.r4.model.Parameters;
import org.hl7.fhir.r4.model.Parameters.ParametersParameterComponent;
import org.hl7.fhir.r4.model.PrimitiveType;
import org.hl7.fhir.r4.model.Reference;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import com.lantanagroup.pdex.common.AsyncJobStatus;
import com.lantanagroup.pdex.common.PayerResolver;
import com.lantanagroup.pdex.common.ProviderAccessOwner;
import com.lantanagroup.pdex.common.ServerReference;
import com.lantanagroup.pdex.export.DavinciDataExportJobParameters.PatientReference;
import com.lantanagroup.pdex.providermembermatch.ProviderMatchGroups;

import ca.uhn.fhir.batch2.api.IJobCoordinator;
import ca.uhn.fhir.batch2.model.JobInstanceStartRequest;
import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.batch.models.Batch2JobStartResponse;
import ca.uhn.fhir.jpa.model.util.JpaConstants;
import ca.uhn.fhir.jpa.searchparam.MatchUrlService;
import ca.uhn.fhir.rest.annotation.IdParam;
import ca.uhn.fhir.rest.annotation.Operation;
import ca.uhn.fhir.rest.annotation.OperationParam;
import ca.uhn.fhir.rest.api.Constants;
import ca.uhn.fhir.rest.server.exceptions.ForbiddenOperationException;
import ca.uhn.fhir.rest.server.exceptions.InvalidRequestException;
import ca.uhn.fhir.rest.server.servlet.ServletRequestDetails;
import ca.uhn.fhir.util.UrlUtil;

import jakarta.servlet.http.HttpServletResponse;

public class DavinciDataExportProvider {

  public static final String OPERATION_DAVINCI_DATA_EXPORT = "$davinci-data-export";
  public static final String OPERATION_DAVINCI_DATA_EXPORT_POLL_STATUS = "$davinci-data-export-poll-status";
  public static final String ATR_DEFINITION = "http://hl7.org/fhir/us/davinci-atr/OperationDefinition/davinci-data-export";

  private static final String PROVIDER_DELTA = "hl7.fhir.us.davinci-pdex#provider-delta";
  private static final Set<String> EXPORT_TYPES = Set.of(
      PROVIDER_DELTA, "hl7.fhir.us.davinci-pdex#provider-download", "hl7.fhir.us.davinci-pdex#provider-snapshot");
  private static final Set<String> OUTPUT_FORMATS = Set.of(Constants.CT_FHIR_NDJSON, "application/ndjson", "ndjson");
  private static final Set<String> RESPONSE_FORMAT_PARAMETERS = Set.of(Constants.PARAM_FORMAT, Constants.PARAM_PRETTY);
  private static final Set<String> SINGLE_PARAMETERS = Set.of("exportType", "_since", "_until", "_outputFormat");
  private static final Set<String> PARAMETERS = Set.of(
      "patient", "exportType", "_since", "_until", "_type", "_typeFilter", "_outputFormat");
  private static final Pattern INSTANT = Pattern.compile(
      "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d+)?(Z|[+-]\\d{2}:\\d{2})$");
  private static final Pattern PATIENT_REFERENCE = Pattern.compile("^Patient/([A-Za-z0-9\\-.]{1,64})(/_history/[^/]+)?$");

  private static final Logger logger = LoggerFactory.getLogger(DavinciDataExportProvider.class);

  private final FhirContext ctx;
  private final DaoRegistry daoRegistry;
  private final IJobCoordinator jobCoordinator;
  private final AsyncJobStatus asyncJobStatus;
  private final PayerResolver payerResolver;
  private final MatchUrlService matchUrlService;

  public DavinciDataExportProvider(FhirContext ctx, DaoRegistry daoRegistry, IJobCoordinator jobCoordinator,
      AsyncJobStatus asyncJobStatus, PayerResolver payerResolver, MatchUrlService matchUrlService) {
    this.ctx = ctx;
    this.daoRegistry = daoRegistry;
    this.jobCoordinator = jobCoordinator;
    this.asyncJobStatus = asyncJobStatus;
    this.payerResolver = payerResolver;
    this.matchUrlService = matchUrlService;
  }

  @Operation(name = OPERATION_DAVINCI_DATA_EXPORT, type = Group.class, manualResponse = true, canonicalUrl = ATR_DEFINITION)
  public void davinciDataExport(@IdParam IIdType theGroupId, ServletRequestDetails theRequestDetails) {
    Group group = daoRegistry.getResourceDao(Group.class).read(theGroupId.toUnqualifiedVersionless(), theRequestDetails);
    String groupId = "Group/" + group.getIdElement().getIdPart();
    ProviderAccessOwner access = ProviderAccessOwner.of(theRequestDetails);
    if (access != null && !ProviderAccessOwner.holdsOwner(group, access.requireOwner())) {
      throw new ForbiddenOperationException(groupId + " is not a result of the organization_id of the access token");
    }
    // The scope check also starts the operation for a user or patient scope on Group, but only a system scope on Group
    // can poll the job.
    if (access != null && !access.hasSystemScopeOn("Group")) {
      throw ProviderAccessOwner.insufficientScope("The scopes of the access token do not allow this export: a system "
          + "scope of Group or of * is required");
    }
    String serverBase = StringUtils.removeEnd(theRequestDetails.getServerBaseForRequest(), "/");
    DavinciDataExportJobParameters jobParameters = jobParameters(theRequestDetails, serverBase, access);
    jobParameters.setGroupId(groupId);
    checkPayer(group, groupId, serverBase);
    jobParameters.setServerBase(serverBase);
    jobParameters.setOriginalRequestUrl(theRequestDetails.getCompleteUrl());

    JobInstanceStartRequest startRequest = new JobInstanceStartRequest();
    startRequest.setJobDefinitionId(DavinciDataExportCtx.DAVINCI_DATA_EXPORT);
    startRequest.setParameters(jobParameters);
    Batch2JobStartResponse response = jobCoordinator.startInstance(theRequestDetails, startRequest);
    String exportType = text(((Parameters) theRequestDetails.getResource()).getParameter(), "exportType");
    if (access == null) {
      logger.info("Started Da Vinci data export job {} for {} with export type {}",
          response.getInstanceId(), groupId, exportType);
    } else {
      logger.info("Started Da Vinci data export job {} for {} with export type {} by organization_id {} client_id {}",
          response.getInstanceId(), groupId, exportType, access.owner(), access.clientId());
    }

    String pollLocation = UrlUtil.sanitizeHeaderValue(serverBase + "/" + OPERATION_DAVINCI_DATA_EXPORT_POLL_STATUS
        + "?" + JpaConstants.PARAM_EXPORT_POLL_STATUS_JOB_ID + "=" + response.getInstanceId());
    HttpServletResponse servletResponse = theRequestDetails.getServletResponse();
    theRequestDetails.getServer().addHeadersToResponse(servletResponse);
    servletResponse.addHeader(Constants.HEADER_CONTENT_LOCATION, pollLocation);
    servletResponse.setStatus(Constants.STATUS_HTTP_202_ACCEPTED);
  }

  @Operation(name = OPERATION_DAVINCI_DATA_EXPORT_POLL_STATUS, manualResponse = true, idempotent = true, deleteEnabled = true)
  public void davinciDataExportPollStatus(
      @OperationParam(name = JpaConstants.PARAM_EXPORT_POLL_STATUS_JOB_ID, typeName = "string", min = 1, max = 1) IPrimitiveType<String> theJobId,
      ServletRequestDetails theRequestDetails) throws IOException {
    if (theJobId == null || StringUtils.isBlank(theJobId.getValueAsString())) {
      throw new InvalidRequestException("The parameter " + JpaConstants.PARAM_EXPORT_POLL_STATUS_JOB_ID + " is required");
    }
    asyncJobStatus.respond(theRequestDetails, theJobId.getValueAsString(), DavinciDataExportCtx.DAVINCI_DATA_EXPORT,
        info -> {
          DavinciDataExportJobParameters parameters = info.getParameters(DavinciDataExportJobParameters.class);
          return new AsyncJobStatus.JobAccess(parameters.getOwner(), parameters.getResourceTypes());
        });
  }

  private void checkPayer(Group group, String groupId, String serverBase) {
    if (!ProviderMatchGroups.hasProfile(group, Set.of(ProviderMatchGroups.MATCH_PROFILE))) {
      throw new InvalidRequestException(groupId + " is not a matched Group of $provider-member-match: it does not have "
          + "the profile " + ProviderMatchGroups.MATCH_PROFILE);
    }
    Organization payer = payerResolver.resolve(group.hasManagingEntity() ? group.getManagingEntity() : null, serverBase);
    if (payer == null) {
      throw new InvalidRequestException(groupId + ": managingEntity names no payer Organization of this server, so the "
          + "opt-out of the members cannot be checked");
    }
  }

  /** Reads the body as the client sent it: HAPI reads a parameter with no value as an absent parameter. */
  private DavinciDataExportJobParameters jobParameters(ServletRequestDetails theRequestDetails, String serverBase,
      ProviderAccessOwner access) {
    List<String> urlParameters = theRequestDetails.getParameters().keySet().stream()
        .filter(name -> !RESPONSE_FORMAT_PARAMETERS.contains(name)).toList();
    if (!urlParameters.isEmpty()) {
      throw new InvalidRequestException("Parameters of " + OPERATION_DAVINCI_DATA_EXPORT
          + " go in the Parameters body, not in the URL: " + String.join(", ", urlParameters));
    }
    IBaseResource body = theRequestDetails.getResource();
    if (body != null && !(body instanceof Parameters)) {
      throw new InvalidRequestException("The body must be a Parameters resource");
    }
    List<ParametersParameterComponent> parameters = body == null ? List.of() : ((Parameters) body).getParameter();
    for (ParametersParameterComponent parameter : parameters) {
      if (!PARAMETERS.contains(parameter.getName())) {
        throw new InvalidRequestException("Parameter '" + parameter.getName() + "' is not a parameter of "
            + OPERATION_DAVINCI_DATA_EXPORT + ". Parameters: " + String.join(", ", PARAMETERS.stream().sorted().toList()));
      }
      if (!parameter.hasValue()) {
        throw new InvalidRequestException(parameter.getName() + ": the parameter has no value");
      }
      if (SINGLE_PARAMETERS.contains(parameter.getName())
          && parameters.stream().filter(p -> parameter.getName().equals(p.getName())).count() > 1) {
        throw new InvalidRequestException(parameter.getName() + ": the parameter can occur only one time");
      }
    }

    List<String> defaultTypes = DavinciDataExportRequest.ALL_TYPES;
    // A type that the token does not cover is refused as sent, never cut from the request. The types are read here only
    // with claims, so a request with no claims gets its 400 answers in the order of the checks below.
    if (access != null) {
      List<String> uncovered = DavinciDataExportRequest.uncoveredTypes(texts(parameters, "_type"),
          DavinciDataExportRequest.splitTypeFilters(texts(parameters, "_typeFilter")), access::covers);
      if (!uncovered.isEmpty()) {
        throw ProviderAccessOwner.insufficientScope("The scopes of the access token do not cover these types: "
            + String.join(", ", uncovered) + ". A type is covered by a system scope of the type or of * with the letter r");
      }
      defaultTypes = access.coveredTypes(DavinciDataExportRequest.ALL_TYPES);
      if (defaultTypes.isEmpty()) {
        throw ProviderAccessOwner.insufficientScope("The scopes of the access token cover no resource type of this "
            + "export. A type is covered by a system scope of the type or of * with the letter r");
      }
    }

    DavinciDataExportJobParameters jobParameters = new DavinciDataExportJobParameters();
    jobParameters.setOwner(access == null ? null : access.owner());
    String exportType = text(parameters, "exportType");
    if (exportType == null || !EXPORT_TYPES.contains(exportType)) {
      throw new InvalidRequestException("exportType: " + (exportType == null ? "the parameter is required" : "'"
          + exportType + "' is not supported") + ". Values: " + String.join(", ", EXPORT_TYPES.stream().sorted().toList()));
    }

    String outputFormat = text(parameters, "_outputFormat");
    if (outputFormat != null && !OUTPUT_FORMATS.contains(outputFormat)) {
      throw new InvalidRequestException("_outputFormat: '" + outputFormat + "' is not supported. Values: "
          + String.join(", ", OUTPUT_FORMATS.stream().sorted().toList()));
    }

    jobParameters.setSince(instant(parameters, "_since"));
    jobParameters.setUntil(instant(parameters, "_until"));
    if (PROVIDER_DELTA.equals(exportType) && jobParameters.getSince() == null) {
      throw new InvalidRequestException("_since: the parameter is required with exportType " + PROVIDER_DELTA);
    }

    jobParameters.setPatients(patients(parameters, serverBase));

    List<String> resourceTypes = DavinciDataExportRequest.resourceTypes(texts(parameters, "_type"), defaultTypes);
    jobParameters.setResourceTypes(resourceTypes);
    List<String> typeFilters = DavinciDataExportRequest.splitTypeFilters(texts(parameters, "_typeFilter"));
    for (String query : typeFilters) {
      String type = DavinciDataExportRequest.checkTypeFilter(query, resourceTypes);
      try {
        matchUrlService.translateMatchUrl(query, ctx.getResourceDefinition(type));
      } catch (RuntimeException e) {
        throw new InvalidRequestException("_typeFilter: '" + query + "' cannot be parsed: " + e.getMessage());
      }
    }
    jobParameters.setTypeFilters(typeFilters);
    return jobParameters;
  }

  private static List<PatientReference> patients(List<ParametersParameterComponent> parameters, String serverBase) {
    List<ParametersParameterComponent> patientParameters = named(parameters, "patient");
    if (patientParameters.isEmpty()) {
      return null;
    }
    List<PatientReference> patients = new ArrayList<>();
    for (ParametersParameterComponent parameter : patientParameters) {
      if (!(parameter.getValue() instanceof Reference reference)
          || (!reference.hasReference() && !reference.getIdentifier().hasValue())) {
        throw new InvalidRequestException("patient: each patient parameter must hold a Reference with a reference or an "
            + "identifier");
      }
      if (!reference.hasReference()) {
        patients.add(new PatientReference("Patient?identifier=" + StringUtils.defaultString(reference.getIdentifier().getSystem())
            + "|" + reference.getIdentifier().getValue(), null));
        continue;
      }
      String sent = reference.getReference();
      // A full URL counts only with the base of this server.
      Matcher matcher = PATIENT_REFERENCE.matcher(ServerReference.local(sent, serverBase));
      patients.add(new PatientReference(sent, matcher.matches() ? "Patient/" + matcher.group(1) : null));
    }
    return patients;
  }

  private static Date instant(List<ParametersParameterComponent> parameters, String name) {
    String value = text(parameters, name);
    if (value == null) {
      return null;
    }
    if (!INSTANT.matcher(value).matches()) {
      throw new InvalidRequestException(name + ": '" + value + "' is not a FHIR instant (date, time and time zone)");
    }
    return new InstantType(value).getValue();
  }

  private static String text(List<ParametersParameterComponent> parameters, String name) {
    List<String> values = texts(parameters, name);
    return values.isEmpty() ? null : values.get(0);
  }

  private static List<String> texts(List<ParametersParameterComponent> parameters, String name) {
    List<String> values = new ArrayList<>();
    for (ParametersParameterComponent parameter : named(parameters, name)) {
      if (!(parameter.getValue() instanceof PrimitiveType<?> primitive) || !primitive.hasValue()) {
        throw new InvalidRequestException(name + ": the value must be a primitive value");
      }
      values.add(primitive.getValueAsString());
    }
    return values;
  }

  private static List<ParametersParameterComponent> named(List<ParametersParameterComponent> parameters, String name) {
    return parameters.stream().filter(p -> name.equals(p.getName())).toList();
  }

}
