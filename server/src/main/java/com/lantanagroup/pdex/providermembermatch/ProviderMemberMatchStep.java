package com.lantanagroup.pdex.providermembermatch;

import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;

import javax.annotation.Nonnull;

import org.hl7.fhir.instance.model.api.IIdType;
import org.hl7.fhir.r4.model.Consent;
import org.hl7.fhir.r4.model.Coverage;
import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.Identifier;
import org.hl7.fhir.r4.model.OperationOutcome;
import org.hl7.fhir.r4.model.OperationOutcome.IssueSeverity;
import org.hl7.fhir.r4.model.OperationOutcome.IssueType;
import org.hl7.fhir.r4.model.Parameters;
import org.hl7.fhir.r4.model.Parameters.ParametersParameterComponent;
import org.hl7.fhir.r4.model.Patient;
import org.hl7.fhir.r4.model.Reference;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Lazy;

import com.lantanagroup.pdex.common.NdjsonFile;
import com.lantanagroup.pdex.common.ProviderAccessOwner;
import com.lantanagroup.pdex.providermembermatch.ProviderMatchGroups.Evaluated;
import com.lantanagroup.pdex.providermembermatch.ProviderMemberEvaluator.Bucket;
import com.lantanagroup.pdex.providermembermatch.ProviderMemberEvaluator.Outcome;

import ca.uhn.fhir.batch2.api.IFirstJobStepWorker;
import ca.uhn.fhir.batch2.api.IJobCoordinator;
import ca.uhn.fhir.batch2.api.IJobDataSink;
import ca.uhn.fhir.batch2.api.JobExecutionFailedException;
import ca.uhn.fhir.batch2.api.RunOutcome;
import ca.uhn.fhir.batch2.api.StepExecutionDetails;
import ca.uhn.fhir.batch2.api.VoidModel;
import ca.uhn.fhir.batch2.jobs.export.models.BulkExportBinaryFileId;
import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.rest.api.server.SystemRequestDetails;
import ca.uhn.fhir.rest.server.exceptions.ResourceNotFoundException;

public class ProviderMemberMatchStep implements IFirstJobStepWorker<ProviderMemberMatchJobParameters, BulkExportBinaryFileId> {

  private static final String NPI_SYSTEM = "http://hl7.org/fhir/sid/us-npi";

  private static final String NO_PAYER = "no member names a payer Organization of this server";

  private static final Logger logger = LoggerFactory.getLogger(ProviderMemberMatchStep.class);

  // Spring sets the value. The initial value is for a step that a unit test makes with new.
  @Value("${app.provider-match.reasons.enabled:true}")
  private boolean reasonsEnabled = true;

  @Autowired
  private FhirContext fhirContext;

  @Autowired
  private DaoRegistry daoRegistry;

  // Lazy because the job definition beans, which use this step, are created before the coordinator.
  @Autowired
  @Lazy
  private IJobCoordinator jobCoordinator;

  @Nonnull
  @Override
  public RunOutcome run(
      @Nonnull StepExecutionDetails<ProviderMemberMatchJobParameters, VoidModel> theStepExecutionDetails,
      @Nonnull IJobDataSink<BulkExportBinaryFileId> theDataSink) throws JobExecutionFailedException {
    try {
      return matchMembers(theStepExecutionDetails, theDataSink);
    } catch (JobExecutionFailedException e) {
      throw e;
    } catch (RuntimeException e) {
      throw failure("Provider member match", e);
    }
  }

  private RunOutcome matchMembers(
      StepExecutionDetails<ProviderMemberMatchJobParameters, VoidModel> theStepExecutionDetails,
      IJobDataSink<BulkExportBinaryFileId> theDataSink) {
    ProviderMemberMatchJobParameters jobParameters = theStepExecutionDetails.getParameters();
    String payerOrganization = jobParameters.getPayerOrganization();
    SystemRequestDetails requestDetails = new SystemRequestDetails();
    Parameters request = (Parameters) fhirContext.newJsonParser().parseResource(jobParameters.getRequestParameters());
    // The evaluator reads the payer Organization, so it exists only when a member names one.
    ProviderMemberEvaluator evaluator = null;
    Reference payer = null;
    if (payerOrganization != null) {
      try {
        evaluator = new ProviderMemberEvaluator(daoRegistry, payerOrganization, jobParameters.getServerBase());
      } catch (RuntimeException e) {
        throw failure("Payer " + payerOrganization, e);
      }
      payer = new Reference(payerOrganization);
    } else {
      logger.info("Provider member match job {}: {}", theStepExecutionDetails.getInstance().getInstanceId(), NO_PAYER);
    }

    List<Evaluated> evaluated = new ArrayList<>();
    List<OperationOutcome> reasons = new ArrayList<>();
    Identifier requester = null;
    int memberNumber = 0;
    for (int index = 0; index < request.getParameter().size(); index++) {
      ParametersParameterComponent memberBundle = request.getParameter().get(index);
      if (!"MemberBundle".equals(memberBundle.getName())) {
        continue;
      }
      memberNumber++;
      Patient patient = (Patient) partResource(memberBundle, "MemberPatient");
      Coverage coverage = (Coverage) partResource(memberBundle, "CoverageToMatch");
      Consent attestation = (Consent) partResource(memberBundle, "Consent");
      if (requester == null) {
        requester = requesterOf(attestation);
      }
      if (payer == null) {
        payer = unresolvedPayor(coverage);
      }

      Outcome outcome;
      try {
        outcome = evaluator == null ? Outcome.notMatched(IssueType.NOTFOUND, NO_PAYER)
            : evaluator.evaluate(patient, coverage, attestation);
      } catch (RuntimeException e) {
        throw failure("MemberBundle[" + memberNumber + "] (member id "
            + ProviderMemberEvaluator.memberIdOf(coverage) + ")", e);
      }
      evaluated.add(new Evaluated(patient, outcome));
      if (outcome.bucket() == Bucket.NOT_MATCHED) {
        reasons.add(reason(outcome, reasonSubject(memberNumber, coverage), index));
      }
    }

    // A cancelled or removed job gets no result. Returning without output ends the step with no retry.
    if (isCancelledOrGone(theStepExecutionDetails.getInstance().getInstanceId())) {
      logger.info("Provider member match job {} is cancelled or removed: no result written",
          theStepExecutionDetails.getInstance().getInstanceId());
      return RunOutcome.SUCCESS;
    }

    String owner = jobParameters.getOwner();
    List<Group> groups = ProviderMatchGroups.build(evaluated, requester, payer, jobParameters.getRequestDate(),
        owner == null ? null : ProviderAccessOwner.identifier(owner));

    StringBuilder ndjson = new StringBuilder();
    for (Group group : groups) {
      IIdType id = daoRegistry.getResourceDao(Group.class).create(group, requestDetails).getId();
      group.setId(id.toUnqualifiedVersionless());
      ndjson.append(fhirContext.newJsonParser().encodeResourceToString(group)).append("\n");
    }

    String parametersNdjson = fhirContext.newJsonParser().encodeResourceToString(ProviderMatchGroups.wrap(groups)) + "\n";

    logger.info("Provider member match processed {} member(s) into {} Group(s)", evaluated.size(), groups.size());

    // Each file is stored before the first accept, so a store failure leaves no accepted file.
    List<BulkExportBinaryFileId> files = new ArrayList<>();
    files.add(storeNdjson("Group", ndjson.toString(), owner, requestDetails));
    files.add(storeNdjson("Parameters", parametersNdjson, owner, requestDetails));
    if (reasonsEnabled && !reasons.isEmpty()) {
      StringBuilder reasonsNdjson = new StringBuilder();
      for (OperationOutcome reason : reasons) {
        reasonsNdjson.append(fhirContext.newJsonParser().encodeResourceToString(reason)).append("\n");
      }
      files.add(storeNdjson("OperationOutcome", reasonsNdjson.toString(), owner, requestDetails));
    }
    files.forEach(theDataSink::accept);
    return RunOutcome.SUCCESS;
  }

  // A tester reads the expression as a zero-based FHIRPath index, so the one-based member number has no brackets.
  private static String reasonSubject(int memberNumber, Coverage coverage) {
    return "MemberBundle " + memberNumber + " (member id " + ProviderMemberEvaluator.memberIdOf(coverage) + ")";
  }

  private static OperationOutcome reason(Outcome outcome, String subject, int parameterIndex) {
    OperationOutcome reason = new OperationOutcome();
    reason.addIssue()
        .setSeverity(IssueSeverity.INFORMATION)
        .setCode(outcome.code())
        .setDiagnostics(subject + ": " + outcome.reason())
        .addExpression("Parameters.parameter[" + parameterIndex + "]");
    return reason;
  }

  // A JobExecutionFailedException fails the job at once. Batch2 retries the step for any other exception.
  private static JobExecutionFailedException failure(String subject, RuntimeException e) {
    return new JobExecutionFailedException(subject + ": " + e.getClass().getSimpleName() + ": " + e.getMessage(), e);
  }

  private BulkExportBinaryFileId storeNdjson(String resourceType, String ndjson, String owner,
      SystemRequestDetails requestDetails) {
    // The Group and Parameters files hold result Groups, and the OperationOutcome file tells why a member is in the
    // not matched Group, so a token must cover Group to read each of them.
    String binaryId = NdjsonFile.store(daoRegistry, ndjson, owner, "Group", requestDetails);

    BulkExportBinaryFileId fileId = new BulkExportBinaryFileId();
    fileId.setResourceType(resourceType);
    fileId.setBinaryId(binaryId);
    return fileId;
  }

  private boolean isCancelledOrGone(String instanceId) {
    try {
      return jobCoordinator.getInstance(instanceId).isCancelled();
    } catch (ResourceNotFoundException e) {
      return true;
    }
  }

  private static org.hl7.fhir.r4.model.Resource partResource(ParametersParameterComponent memberBundle, String name) {
    return memberBundle.getPart().stream()
        .filter(p -> name.equals(p.getName()))
        .map(ParametersParameterComponent::getResource)
        .findFirst()
        .orElseThrow();
  }

  /**
   * The payor as sent, without its reference text: the server rejects a stored reference that it cannot resolve,
   * and a reference to an Organization that is not a payer must not look like the payer.
   */
  private static Reference unresolvedPayor(Coverage coverage) {
    Reference payor = coverage.hasPayor() ? coverage.getPayorFirstRep().copy() : new Reference();
    String referenceText = payor.getReference();
    payor.setReference(null);
    if (payor.isEmpty()) {
      payor.setDisplay(referenceText);
    }
    return payor;
  }

  private static Identifier requesterOf(Consent attestation) {
    return Stream.concat(
            attestation.getOrganization().stream(), attestation.getPerformer().stream())
        .map(Reference::getIdentifier)
        .filter(i -> NPI_SYSTEM.equals(i.getSystem()) && i.hasValue())
        .findFirst()
        .orElse(null);
  }

}
