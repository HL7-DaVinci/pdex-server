package com.lantanagroup.pdex.export;

import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.Predicate;

import javax.annotation.Nonnull;

import org.hl7.fhir.instance.model.api.IBaseResource;
import org.hl7.fhir.instance.model.api.IIdType;
import org.hl7.fhir.r4.model.CodeableConcept;
import org.hl7.fhir.r4.model.Coding;
import org.hl7.fhir.r4.model.DomainResource;
import org.hl7.fhir.r4.model.ExplanationOfBenefit;
import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.Group.GroupMemberComponent;
import org.hl7.fhir.r4.model.IdType;
import org.hl7.fhir.r4.model.OperationOutcome;
import org.hl7.fhir.r4.model.OperationOutcome.IssueSeverity;
import org.hl7.fhir.r4.model.OperationOutcome.IssueType;
import org.hl7.fhir.r4.model.Organization;
import org.hl7.fhir.r4.model.Patient;
import org.hl7.fhir.r4.model.Provenance;
import org.hl7.fhir.r4.model.Reference;
import org.hl7.fhir.r4.model.RelatedPerson;
import org.hl7.fhir.r4.model.Resource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Lazy;

import com.lantanagroup.pdex.common.AsyncJobResults;
import com.lantanagroup.pdex.common.NdjsonFile;
import com.lantanagroup.pdex.common.PayerResolver;
import com.lantanagroup.pdex.common.ProviderAccessOptOut;
import com.lantanagroup.pdex.common.ServerReference;
import com.lantanagroup.pdex.export.DavinciDataExportJobParameters.PatientReference;

import ca.uhn.fhir.batch2.api.IFirstJobStepWorker;
import ca.uhn.fhir.batch2.api.IJobCoordinator;
import ca.uhn.fhir.batch2.api.IJobDataSink;
import ca.uhn.fhir.batch2.api.JobExecutionFailedException;
import ca.uhn.fhir.batch2.api.RunOutcome;
import ca.uhn.fhir.batch2.api.StepExecutionDetails;
import ca.uhn.fhir.batch2.api.VoidModel;
import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.searchparam.MatchUrlService;
import ca.uhn.fhir.jpa.searchparam.SearchParameterMap;
import ca.uhn.fhir.rest.api.server.SystemRequestDetails;
import ca.uhn.fhir.rest.param.DateRangeParam;
import ca.uhn.fhir.rest.param.ReferenceOrListParam;
import ca.uhn.fhir.rest.param.ReferenceParam;
import ca.uhn.fhir.rest.param.TokenOrListParam;
import ca.uhn.fhir.rest.param.TokenParam;
import ca.uhn.fhir.rest.server.exceptions.ResourceNotFoundException;

/**
 * Searches the records of each permitted member of the Group, one type and one member at a time, so that only a record
 * that a search for a permitted member found can get into a file.
 */
public class DavinciDataExportStep implements IFirstJobStepWorker<DavinciDataExportJobParameters, AsyncJobResults> {

  static final int SEARCH_LIMIT = 1000;
  private static final String PDEX_PROVENANCE = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-provenance";
  private static final String PARTICIPANT_TYPE_SYSTEM = "http://hl7.org/fhir/us/core/CodeSystem/us-core-provenance-participant-type";

  private static final Logger logger = LoggerFactory.getLogger(DavinciDataExportStep.class);

  @Autowired
  private FhirContext fhirContext;

  @Autowired
  private DaoRegistry daoRegistry;

  @Autowired
  private MatchUrlService matchUrlService;

  // Lazy because the job definition beans, which use this step, are created before the coordinator.
  @Autowired
  @Lazy
  private IJobCoordinator jobCoordinator;

  @Nonnull
  @Override
  public RunOutcome run(
      @Nonnull StepExecutionDetails<DavinciDataExportJobParameters, VoidModel> theStepExecutionDetails,
      @Nonnull IJobDataSink<AsyncJobResults> theDataSink) throws JobExecutionFailedException {
    try {
      return new Export(theStepExecutionDetails.getParameters()).run(
          theStepExecutionDetails.getInstance().getInstanceId(), theDataSink);
    } catch (JobExecutionFailedException e) {
      throw e;
    } catch (RuntimeException e) {
      throw failure("Da Vinci data export", e);
    }
  }

  // A JobExecutionFailedException fails the job at once. Batch2 retries the step for any other exception.
  private static JobExecutionFailedException failure(String subject, RuntimeException e) {
    return new JobExecutionFailedException(subject + ": " + e.getClass().getSimpleName() + ": " + e.getMessage(), e);
  }

  /** The state of one run of the step. */
  private class Export {

    private final DavinciDataExportJobParameters parameters;
    private final Date transactionTime = new Date();
    private final SystemRequestDetails requestDetails = new SystemRequestDetails();
    private final List<OperationOutcome> errors = new ArrayList<>();
    private final Map<String, Resource> exported = new LinkedHashMap<>();
    private final List<String> permitted = new ArrayList<>();
    private final Map<String, Boolean> optOutByPatient = new HashMap<>();
    private final Set<String> suppressedRecords = new HashSet<>();
    private final RecordOwners owners;
    private ProviderAccessOptOut optOut;
    private Organization payer;
    private Provenance transmitter;

    Export(DavinciDataExportJobParameters parameters) {
      this.parameters = parameters;
      this.owners = new RecordOwners(fhirContext, daoRegistry, requestDetails, parameters.getServerBase());
    }

    RunOutcome run(String instanceId, IJobDataSink<AsyncJobResults> theDataSink) {
      String groupId = parameters.getGroupId();
      Group group;
      try {
        group = daoRegistry.getResourceDao(Group.class).read(new IdType(groupId), requestDetails);
        // The payer comes from the Group that gives the members, so both come from the same version.
        payer = new PayerResolver(daoRegistry).resolve(group.hasManagingEntity() ? group.getManagingEntity() : null,
            parameters.getServerBase());
      } catch (RuntimeException e) {
        throw failure(groupId, e);
      }
      if (payer == null) {
        throw failure(groupId, new IllegalStateException("managingEntity names no payer Organization of this server"));
      }

      checkMembers(selectedMembers(group, groupId), payer);
      List<String> types = parameters.getResourceTypes();
      for (String member : permitted) {
        if (types.contains("Patient")) {
          addMemberRecords("Patient", member);
        }
        for (String type : DavinciDataExportRequest.PATIENT_SEARCH_TYPES) {
          if (types.contains(type)) {
            addMemberRecords(type, member);
          }
        }
      }
      if (types.contains("Group") && !permitted.isEmpty() && isInWindow(group, true)) {
        add(groupCopy(group));
      }
      if (types.contains("Provenance")) {
        for (String member : permitted) {
          addStoredProvenance(member);
        }
      }
      addSupportingRecords(types);
      if (!exported.isEmpty()) {
        transmitter = transmitter();
        add(transmitter);
      }

      // A cancelled or removed job gets no result. Returning without output ends the step with no retry.
      if (isCancelledOrGone(instanceId)) {
        logger.info("Da Vinci data export job {} is cancelled or removed: no result written", instanceId);
        return RunOutcome.SUCCESS;
      }

      Map<String, List<Resource>> files = new LinkedHashMap<>();
      for (Resource resource : exported.values()) {
        files.computeIfAbsent(resource.fhirType(), k -> new ArrayList<>()).add(resource);
      }
      if (!errors.isEmpty()) {
        files.put("OperationOutcome", new ArrayList<>(errors));
      }
      // Every file is stored before the accept, so a store failure leaves no accepted file.
      AsyncJobResults results = new AsyncJobResults();
      results.setTransactionTime(transactionTime);
      for (Map.Entry<String, List<Resource>> file : files.entrySet()) {
        results.getResourceTypeToBinaryIds().put(file.getKey(),
            List.of(storeNdjson(file.getValue(), typeLabel(file.getKey(), file.getValue()))));
      }
      logger.info("Da Vinci data export job {} wrote {} record(s) of {} permitted member(s) and {} error entry(s)",
          instanceId, exported.size(), permitted.size(), errors.size());
      theDataSink.accept(results);
      return RunOutcome.SUCCESS;
    }

    /** The active Patient members of the Group, limited to the patient parameter when the request has one. */
    private List<String> selectedMembers(Group group, String groupId) {
      List<String> members = group.getMember().stream()
          .filter(m -> !m.getInactive())
          .map(this::patientOf)
          .filter(m -> m != null)
          .distinct()
          .toList();
      if (parameters.getPatients() == null) {
        return members;
      }
      Set<String> requested = new HashSet<>();
      for (PatientReference patient : parameters.getPatients()) {
        if (patient.getPatient() != null && members.contains(patient.getPatient())) {
          requested.add(patient.getPatient());
        } else {
          errors.add(issue(IssueType.NOTFOUND,
              patient.getSent() + " was ignored: it is not a member of " + groupId + "."));
        }
      }
      return members.stream().filter(requested::contains).toList();
    }

    private void checkMembers(List<String> members, Organization payer) {
      optOut = new ProviderAccessOptOut(daoRegistry, payer, parameters.getServerBase());
      for (String member : members) {
        boolean isOptedOut;
        try {
          isOptedOut = isOptedOut(member);
        } catch (RuntimeException e) {
          throw failure("Consent for " + member, e);
        }
        if (isOptedOut) {
          errors.add(issue(IssueType.SUPPRESSED,
              "No data of " + member + " is in this export because of consent, privacy or access rules."));
        } else {
          permitted.add(member);
        }
      }
    }

    private void addMemberRecords(String type, String member) {
      List<Resource> records;
      try {
        records = search(type, true, map -> {
          if ("Patient".equals(type)) {
            map.add("_id", new TokenParam(new IdType(member).getIdPart()));
          } else {
            map.add("patient", new ReferenceParam(member));
          }
        });
      } catch (RuntimeException e) {
        throw failure(type + " for " + member, e);
      }
      for (Resource record : records) {
        // The own Patient record of a member is not a record of a second person, also with a link to another Patient.
        if (!"Patient".equals(type) && !isOnlyInPermittedCompartments(record, member)) {
          if (suppressedRecords.add(referenceOf(record))) {
            errors.add(issue(IssueType.SUPPRESSED,
                referenceOf(record) + " is not in this export because of consent, privacy or access rules."));
          }
          continue;
        }
        if (record instanceof ExplanationOfBenefit eob) {
          Optional<ExplanationOfBenefit> nonFinancial = NonFinancialClaim.of(eob);
          if (nonFinancial.isEmpty()) {
            errors.add(issue(IssueType.NOTSUPPORTED, referenceOf(eob)
                + " is not in this export: it cannot be given in a non-financial form."));
            continue;
          }
          add(nonFinancial.get());
        } else {
          add(record);
        }
      }
    }

    /**
     * False when the record is also in the Patient compartment of a second person who is opted out, or who is not in
     * the patient parameter of the request.
     */
    private String patientOf(GroupMemberComponent member) {
      if (!member.getEntity().hasReference()) {
        return null;
      }
      IIdType id = new IdType(ServerReference.local(member.getEntity().getReference(), parameters.getServerBase()));
      return "Patient".equals(id.getResourceType()) && id.hasIdPart() && !id.hasBaseUrl() ? "Patient/" + id.getIdPart() : null;
    }

    private boolean isOnlyInPermittedCompartments(Resource record, String member) {
      // A contained Patient is a second person whose opt-out cannot be checked.
      if (record instanceof DomainResource resource && resource.getContained().stream().anyMatch(c -> c instanceof Patient)) {
        return false;
      }
      Predicate<String> allowed = owner -> owner.equals(member) || permitted.contains(owner)
          || (parameters.getPatients() == null && !isOptedOut(owner));
      try {
        return owners.of(record).stream().allMatch(allowed);
      } catch (RuntimeException e) {
        // The message names the record and not the second person, who is not in the request.
        throw failure("Consent check for a second person of " + referenceOf(record), e);
      }
    }

    private boolean isOptedOut(String patient) {
      // A Patient of another server has no Consent on this server.
      if (!patient.startsWith("Patient/")) {
        return false;
      }
      Boolean known = optOutByPatient.get(patient);
      if (known == null) {
        known = optOut.isOptedOut(patient, transactionTime);
        optOutByPatient.put(patient, known);
      }
      return known;
    }

    /**
     * The stored Provenance records that target a record of this member, and in which no reference names a record of
     * another person or a record whose owners cannot be known.
     */
    private void addStoredProvenance(String member) {
      Map<String, Set<String>> ownersOfRecords = new HashMap<>();
      ownersOfRecords.put(member, Set.of(member));
      for (String type : DavinciDataExportRequest.PATIENT_SEARCH_TYPES) {
        List<Resource> records;
        try {
          records = searchAll(type, map -> map.add("patient", new ReferenceParam(member)));
        } catch (RuntimeException e) {
          throw failure(type + " for the Provenance of " + member, e);
        }
        for (Resource record : records) {
          ownersOfRecords.put(referenceOf(record), owners.of(record));
        }
      }
      ReferenceOrListParam targets = new ReferenceOrListParam();
      ownersOfRecords.keySet().forEach(reference -> targets.addOr(new ReferenceParam(reference)));
      List<Resource> provenances;
      try {
        provenances = search("Provenance", true, map -> map.add("target", targets));
      } catch (RuntimeException e) {
        throw failure("Provenance for " + member, e);
      }
      for (Resource resource : provenances) {
        Provenance provenance = (Provenance) resource;
        boolean onlyThisMember = provenance.getContained().stream()
            .noneMatch(c -> c instanceof Patient || c instanceof RelatedPerson)
            && fhirContext.newTerser().getAllPopulatedChildElementsOfType(provenance, Reference.class).stream()
                .map(reference -> owners.ofReference(reference, ownersOfRecords))
                .allMatch(found -> found != null && found.stream().allMatch(member::equals));
        if (onlyThisMember) {
          add(provenance);
        }
      }
    }

    /** Records of the supporting types that an exported record refers to. One step, no chain. */
    private void addSupportingRecords(List<String> types) {
      Map<String, Set<String>> referenced = new LinkedHashMap<>();
      for (Resource resource : exported.values()) {
        for (Reference reference : fhirContext.newTerser().getAllPopulatedChildElementsOfType(resource, Reference.class)) {
          IIdType id = new IdType(ServerReference.local(reference.getReference(), parameters.getServerBase()));
          if (reference.hasReference() && id.hasResourceType() && id.hasIdPart() && !id.hasBaseUrl()
              && DavinciDataExportRequest.SUPPORTING_TYPES.contains(id.getResourceType())
              && types.contains(id.getResourceType())) {
            referenced.computeIfAbsent(id.getResourceType(), k -> new LinkedHashSet<>()).add(id.getIdPart());
          }
        }
      }
      for (Map.Entry<String, Set<String>> entry : referenced.entrySet()) {
        TokenOrListParam ids = new TokenOrListParam();
        entry.getValue().forEach(id -> ids.addOr(new TokenParam(id)));
        List<Resource> records;
        try {
          records = search(entry.getKey(), false, map -> map.add("_id", ids));
        } catch (RuntimeException e) {
          throw failure(entry.getKey() + " that the export refers to", e);
        }
        records.forEach(this::add);
      }
    }

    private Group groupCopy(Group group) {
      Group copy = group.copy();
      // Text and extensions can name a member who is left out.
      copy.setText(null);
      copy.getExtension().clear();
      copy.getModifierExtension().clear();
      copy.getMember().removeIf((GroupMemberComponent m) -> m.getInactive() || !permitted.contains(patientOf(m)));
      // A member names its contained Patient in entity.reference or in an extension of entity.
      Set<String> containedReferences = new HashSet<>();
      for (GroupMemberComponent member : copy.getMember()) {
        containedReferences.add(member.getEntity().getReference());
        member.getEntity().getExtension().stream()
            .filter(e -> e.getValue() instanceof Reference)
            .forEach(e -> containedReferences.add(((Reference) e.getValue()).getReference()));
      }
      copy.getContained().removeIf(c -> !containedReferences.contains("#" + c.getIdElement().getIdPart().replaceFirst("^#", "")));
      if (copy.hasQuantity()) {
        copy.setQuantity(copy.getMember().size());
      }
      return copy;
    }

    private Provenance transmitter() {
      Provenance provenance = new Provenance();
      provenance.setId(UUID.randomUUID().toString());
      provenance.getMeta().addProfile(PDEX_PROVENANCE);
      provenance.setRecorded(transactionTime);
      provenance.addAgent()
          .setType(new CodeableConcept(new Coding(PARTICIPANT_TYPE_SYSTEM, "transmitter", "Transmitter")))
          .setWho(new Reference("Organization/" + payer.getIdElement().getIdPart()));
      exported.keySet().forEach(reference -> provenance.addTarget(new Reference(reference)));
      return provenance;
    }

    /**
     * Records of the type that match one of its _typeFilter queries and the time limits. The time limits are checked
     * on meta.lastUpdated: _since and _until are exclusive, the transaction time is inclusive.
     */
    private List<Resource> search(String type, boolean useSince, Consumer<SearchParameterMap> criteria) {
      Date upper = parameters.getUntil() != null && parameters.getUntil().before(transactionTime)
          ? parameters.getUntil() : transactionTime;
      Map<String, Resource> found = new LinkedHashMap<>();
      for (SearchParameterMap map : filterMaps(type)) {
        criteria.accept(map);
        map.setLastUpdated(new DateRangeParam(useSince ? parameters.getSince() : null, upper));
        for (Resource resource : run(type, map)) {
          if (isInWindow(resource, useSince)) {
            found.putIfAbsent(referenceOf(resource), resource);
          }
        }
      }
      return new ArrayList<>(found.values());
    }

    /** All records that match the criteria, with no filter and no time limit. */
    private List<Resource> searchAll(String type, Consumer<SearchParameterMap> criteria) {
      SearchParameterMap map = new SearchParameterMap();
      criteria.accept(map);
      return run(type, map);
    }

    private List<Resource> run(String type, SearchParameterMap map) {
      map.setLoadSynchronous(true);
      map.setLoadSynchronousUpTo(SEARCH_LIMIT);
      List<IBaseResource> resources = daoRegistry.getResourceDao(type).search(map, requestDetails).getAllResources();
      // A search that reaches the limit could have dropped a record.
      if (resources.size() >= SEARCH_LIMIT) {
        throw new IllegalStateException("The search reached the limit of " + SEARCH_LIMIT);
      }
      return resources.stream().map(Resource.class::cast).toList();
    }

    private List<SearchParameterMap> filterMaps(String type) {
      List<SearchParameterMap> maps = new ArrayList<>();
      for (String query : parameters.getTypeFilters()) {
        if (query.startsWith(type + "?")) {
          maps.add(matchUrlService.translateMatchUrl(query, fhirContext.getResourceDefinition(type)));
        }
      }
      return maps.isEmpty() ? List.of(new SearchParameterMap()) : maps;
    }

    private boolean isInWindow(Resource resource, boolean useSince) {
      Date lastUpdated = resource.getMeta().getLastUpdated();
      return lastUpdated != null
          && (!useSince || parameters.getSince() == null || lastUpdated.after(parameters.getSince()))
          && (parameters.getUntil() == null || lastUpdated.before(parameters.getUntil()))
          && !lastUpdated.after(transactionTime);
    }

    private void add(Resource resource) {
      exported.putIfAbsent(referenceOf(resource), resource);
    }

    /**
     * The type that a token must cover to read the file. The error file and a Transmitter Provenance alone hold no
     * member data, and the export writes them with no regard to the scopes, so they have none.
     */
    private String typeLabel(String fileType, List<Resource> resources) {
      boolean onlyTransmitter = resources.size() == 1 && resources.get(0) == transmitter;
      return "OperationOutcome".equals(fileType) || onlyTransmitter ? null : fileType;
    }

    private String storeNdjson(List<Resource> resources, String typeLabel) {
      StringBuilder ndjson = new StringBuilder();
      for (Resource resource : resources) {
        ndjson.append(fhirContext.newJsonParser().encodeResourceToString(resource)).append("\n");
      }
      return NdjsonFile.store(daoRegistry, ndjson.toString(), parameters.getOwner(), typeLabel, requestDetails);
    }
  }


  private static String referenceOf(Resource resource) {
    return resource.fhirType() + "/" + resource.getIdElement().getIdPart();
  }

  private static OperationOutcome issue(IssueType code, String text) {
    OperationOutcome outcome = new OperationOutcome();
    outcome.addIssue().setSeverity(IssueSeverity.WARNING).setCode(code).setDiagnostics(text);
    return outcome;
  }

  private boolean isCancelledOrGone(String instanceId) {
    try {
      return jobCoordinator.getInstance(instanceId).isCancelled();
    } catch (ResourceNotFoundException e) {
      return true;
    }
  }

}
