package com.lantanagroup.pdex.providermembermatch;

import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.Year;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import org.apache.commons.lang3.StringUtils;

import org.hl7.fhir.instance.model.api.IBaseResource;
import org.hl7.fhir.r4.model.Consent;
import org.hl7.fhir.r4.model.Consent.ConsentProvisionType;
import org.hl7.fhir.r4.model.Consent.ConsentState;
import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.Organization;
import org.hl7.fhir.r4.model.Practitioner;
import org.hl7.fhir.r4.model.PractitionerRole;
import org.hl7.fhir.r4.model.Reference;
import org.hl7.fhir.r4.model.Coverage;
import org.hl7.fhir.r4.model.HumanName;
import org.hl7.fhir.r4.model.IdType;
import org.hl7.fhir.r4.model.Identifier;
import org.hl7.fhir.r4.model.Patient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import com.lantanagroup.pdex.common.PayerResolver;

import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.searchparam.SearchParameterMap;
import ca.uhn.fhir.rest.api.server.SystemRequestDetails;
import ca.uhn.fhir.rest.param.ReferenceParam;
import ca.uhn.fhir.rest.param.TokenOrListParam;
import ca.uhn.fhir.rest.param.TokenParam;
import ca.uhn.fhir.rest.server.exceptions.ResourceGoneException;
import ca.uhn.fhir.rest.server.exceptions.ResourceNotFoundException;

/** Decides the result bucket of one submitted member. */
public class ProviderMemberEvaluator {

  public enum Bucket { MATCHED, NOT_MATCHED, CONSENT_CONSTRAINED }

  /** patientId is the relative reference of the stored Patient. It is null for NOT_MATCHED. */
  public record Outcome(Bucket bucket, String patientId) {
    public static Outcome notMatched() {
      return new Outcome(Bucket.NOT_MATCHED, null);
    }
  }

  private static final String NPI_SYSTEM = "http://hl7.org/fhir/sid/us-npi";
  private static final String PURPOSE_SYSTEM = "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/pdex-consent-api-purpose";
  private static final String ATTRIBUTION_SYSTEM = "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/PdexMemberAttributionCS";
  private static final String TREATMENT_RELATIONSHIP_PROFILE = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-treatment-relationship";
  private static final int SEARCH_LIMIT = 1000;
  private static final Pattern RELATIVE_REFERENCE = Pattern.compile("^[A-Za-z]+/[^/:#?]+(/_history/[^/]+)?$");

  private static final Logger logger = LoggerFactory.getLogger(ProviderMemberEvaluator.class);

  private final DaoRegistry daoRegistry;
  private final String payerOrganization;
  private final Organization payer;
  private final PayerResolver payerResolver;

  public ProviderMemberEvaluator(DaoRegistry daoRegistry, String payerOrganization) {
    this.daoRegistry = daoRegistry;
    this.payerOrganization = payerOrganization;
    // The payer Organization is needed for identifier-only references.
    this.payer = daoRegistry.getResourceDao(Organization.class)
        .read(new IdType(payerOrganization), new SystemRequestDetails());
    this.payerResolver = new PayerResolver(daoRegistry);
  }

  public Outcome evaluate(Patient memberPatient, Coverage coverageToMatch, Consent attestation) {
    Patient storedPatient = matchMember(memberPatient, coverageToMatch);
    if (storedPatient == null) {
      return Outcome.notMatched();
    }
    String patientId = storedPatient.getIdElement().toUnqualifiedVersionless().getValue();
    String memberId = memberIdOf(coverageToMatch);

    if (isOptedOut(patientId)) {
      logger.info("Provider member match: member id {} is consent constrained: opt-out for the payer", memberId);
      return new Outcome(Bucket.CONSENT_CONSTRAINED, patientId);
    }
    String failure = treatmentRelationshipFailure(patientId, attestation);
    if (failure != null) {
      notMatched(memberId, failure);
      return Outcome.notMatched();
    }
    return new Outcome(Bucket.MATCHED, patientId);
  }


  private boolean isOptedOut(String patientId) {
    Comparator<Consent> newestFirst = Comparator
        .comparingLong((Consent c) -> instant(c.getProvision().getPeriod().getStartElement().getValueAsString()))
        .thenComparingLong(c -> c.getMeta().hasLastUpdated() ? c.getMeta().getLastUpdated().getTime() : Long.MIN_VALUE)
        .reversed()
        .thenComparingInt(c -> c.getProvision().getType() == ConsentProvisionType.DENY ? 0 : 1);
    SearchParameterMap map = new SearchParameterMap().add("patient", new ReferenceParam(patientId));
    List<Consent> history = searchAll(Consent.class, map).stream()
        .filter(ProviderMemberEvaluator::isProviderAccessConsent)
        .filter(c -> c.getOrganization().stream().anyMatch(o -> namesPayer(o)))
        .sorted(newestFirst)
        .toList();
    return !history.isEmpty() && history.get(0).getProvision().getType() == ConsentProvisionType.DENY;
  }

  /** A search that reaches the limit could have dropped a result, so it stops the match. */
  private <T extends IBaseResource> List<T> searchAll(Class<T> type, SearchParameterMap map) {
    map.setLoadSynchronous(true);
    map.setLoadSynchronousUpTo(SEARCH_LIMIT);
    List<T> found = daoRegistry.getResourceDao(type).search(map, new SystemRequestDetails()).getAllResources()
        .stream().map(type::cast).toList();
    if (found.size() >= SEARCH_LIMIT) {
      throw new IllegalStateException("The " + type.getSimpleName() + " search reached the limit of " + SEARCH_LIMIT);
    }
    return found;
  }

  private static boolean isProviderAccessConsent(Consent consent) {
    return consent.getStatus() == ConsentState.ACTIVE && consent.getCategory().stream()
        .anyMatch(c -> c.getCoding().stream()
            .anyMatch(k -> PURPOSE_SYSTEM.equals(k.getSystem()) && "provider-access".equals(k.getCode())));
  }

  private boolean namesPayer(Reference reference) {
    String text = reference.getReference();
    if (text != null && !text.isEmpty()) {
      if (text.equals(payerOrganization)) {
        return true;
      }
      if (RELATIVE_REFERENCE.matcher(text).matches() && RELATIVE_REFERENCE.matcher(payerOrganization).matches()
          && Objects.equals(referenceParts(text), referenceParts(payerOrganization))) {
        return true;
      }
    }
    Identifier identifier = reference.getIdentifier();
    return identifier != null && identifier.hasValue() && payer.getIdentifier().stream()
        .anyMatch(e -> Objects.equals(e.getSystem(), identifier.getSystem())
            && Objects.equals(e.getValue(), identifier.getValue()));
  }

  /** Type and id of a reference, or null. The history part is cut off. */
  private static List<String> referenceParts(String reference) {
    String[] segments = reference.split("/_history/")[0].split("/");
    if (segments.length < 2 || segments[segments.length - 1].isEmpty() || segments[segments.length - 2].isEmpty()) {
      return null;
    }
    return List.of(segments[segments.length - 2], segments[segments.length - 1]);
  }

  /** Epoch milliseconds like JavaScript Date.parse in UTC, or the smallest value for any other form. */
  private static long instant(String value) {
    if (value == null) {
      return Long.MIN_VALUE;
    }
    try {
      if (value.matches("\\d{4}")) {
        return Year.parse(value).atDay(1).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
      }
      if (value.matches("\\d{4}-\\d{2}")) {
        return YearMonth.parse(value).atDay(1).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
      }
      if (value.matches("\\d{4}-\\d{2}-\\d{2}")) {
        return LocalDate.parse(value).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
      }
      return OffsetDateTime.parse(value).toInstant().toEpochMilli();
    } catch (DateTimeException e) {
      return Long.MIN_VALUE;
    }
  }

  /** Returns the reason for NOT_MATCHED, or null when the attestation is covered by a treatment relationship list. */
  private String treatmentRelationshipFailure(String patientId, Consent attestation) {
    if (attestation.getStatus() != ConsentState.ACTIVE) {
      return "attestation is not active";
    }
    if (attestation.getProvision().getType() == ConsentProvisionType.DENY) {
      return "attestation is deny";
    }
    Set<String> attestationNpis = new HashSet<>();
    attestation.getPerformer().forEach(r -> addNpi(attestationNpis, r.getIdentifier()));
    attestation.getOrganization().forEach(r -> addNpi(attestationNpis, r.getIdentifier()));
    if (attestationNpis.isEmpty()) {
      return "no NPI in the attestation";
    }

    List<Group> lists = findTreatmentRelationshipLists(patientId);
    if (lists.isEmpty()) {
      return "no treatment relationship list for the member";
    }
    Set<String> listNpis = new HashSet<>();
    for (Group list : lists) {
      for (Group.GroupMemberComponent member : list.getMember()) {
        if (!member.getInactive()) {
          listNpis.addAll(npisOf(member.getEntity()));
        }
      }
    }
    return attestationNpis.stream().anyMatch(listNpis::contains) ? null : "no NPI in common with the treatment relationship list";
  }

  private List<Group> findTreatmentRelationshipLists(String patientId) {
    SearchParameterMap map = new SearchParameterMap().add("characteristic", new TokenParam(ATTRIBUTION_SYSTEM, "pdex-member"));
    return searchAll(Group.class, map).stream()
        .filter(g -> g.getMeta().hasProfile(TREATMENT_RELATIONSHIP_PROFILE))
        .filter(g -> g.hasManagingEntity() && namesPayer(g.getManagingEntity()))
        .filter(g -> !g.hasActive() || g.getActive())
        .filter(g -> g.getCharacteristic().stream().anyMatch(c ->
            !c.getExclude()
                && c.getCode().getCoding().stream().anyMatch(k -> ATTRIBUTION_SYSTEM.equals(k.getSystem()) && "pdex-member".equals(k.getCode()))
                && c.hasValueReference() && c.getValueReference().hasReference()
                && patientId.equals(new IdType(c.getValueReference().getReference()).toUnqualifiedVersionless().getValue())))
        .toList();
  }

  private Set<String> npisOf(Reference entity) {
    Set<String> npis = new HashSet<>();
    IBaseResource resource = readOrNull(entity);
    if (resource instanceof Practitioner practitioner) {
      practitioner.getIdentifier().forEach(i -> addNpi(npis, i));
    } else if (resource instanceof PractitionerRole role) {
      for (Reference reference : List.of(role.getPractitioner(), role.getOrganization())) {
        IBaseResource target = readOrNull(reference);
        if (target instanceof Practitioner p) {
          p.getIdentifier().forEach(i -> addNpi(npis, i));
        } else if (target instanceof Organization o) {
          o.getIdentifier().forEach(i -> addNpi(npis, i));
        }
      }
    }
    return npis;
  }

  /**
   * Reads a relative reference of this server. Gives null when the reference is absent or not relative, when this
   * server does not support the resource type, or when the resource is not found or is gone. Other errors propagate.
   */
  private IBaseResource readOrNull(Reference reference) {
    if (reference == null || !reference.hasReference() || !RELATIVE_REFERENCE.matcher(reference.getReference()).matches()) {
      return null;
    }
    IdType id = new IdType(reference.getReference());
    if (!daoRegistry.isResourceTypeSupported(id.getResourceType())) {
      return null;
    }
    try {
      return daoRegistry.getResourceDao(id.getResourceType()).read(id.toUnqualifiedVersionless(), new SystemRequestDetails());
    } catch (ResourceNotFoundException | ResourceGoneException e) {
      return null;
    }
  }

  private static void addNpi(Set<String> npis, Identifier identifier) {
    if (identifier != null && NPI_SYSTEM.equals(identifier.getSystem()) && identifier.hasValue()) {
      npis.add(identifier.getValue());
    }
  }

  private Patient matchMember(Patient submitted, Coverage coverageToMatch) {
    String memberId = memberIdOf(coverageToMatch);
    Organization payor = payerResolver.resolve(coverageToMatch.hasPayor() ? coverageToMatch.getPayorFirstRep() : null);
    if (payor == null || !payerOrganization.equals("Organization/" + payor.getIdElement().getIdPart())) {
      return notMatched(memberId, "the payor is not the payer of the request");
    }
    TokenOrListParam identifiers = new TokenOrListParam();
    for (Identifier identifier : coverageToMatch.getIdentifier()) {
      if (StringUtils.isNotBlank(identifier.getValue())) {
        identifiers.add(identifier.getSystem(), identifier.getValue());
      }
    }
    if (StringUtils.isNotBlank(coverageToMatch.getSubscriberId())) {
      identifiers.add(null, coverageToMatch.getSubscriberId());
    }
    if (identifiers.getValuesAsQueryTokens().isEmpty()) {
      return notMatched(memberId, "no member id in the submitted Coverage");
    }

    SearchParameterMap map = new SearchParameterMap().add("identifier", identifiers);
    List<Coverage> ours = searchAll(Coverage.class, map).stream()
        .filter(c -> c.getStatus() == Coverage.CoverageStatus.ACTIVE)
        .filter(c -> c.getPayor().stream().anyMatch(p -> namesPayer(p)))
        .toList();
    if (ours.isEmpty()) {
      return notMatched(memberId, "no active Coverage with this member id for the payer");
    }
    if (ours.size() > 1) {
      return notMatched(memberId, "more than one Coverage with this member id for the payer");
    }

    Patient stored = daoRegistry.getResourceDao(Patient.class)
        .read(new IdType(ours.get(0).getBeneficiary().getReference()), new SystemRequestDetails());
    if (!stored.hasBirthDate() || !submitted.hasBirthDate()
        || !stored.getBirthDateElement().getValueAsString().equals(submitted.getBirthDateElement().getValueAsString())) {
      return notMatched(memberId, "birth date differs");
    }
    Set<String> storedFamilies = familyNames(stored);
    if (familyNames(submitted).stream().noneMatch(storedFamilies::contains)) {
      return notMatched(memberId, "family name differs");
    }
    return stored;
  }

  private static <T> T notMatched(String memberId, String reason) {
    logger.info("Provider member match: member id {} not matched: {}", memberId, reason);
    return null;
  }

  private static Set<String> familyNames(Patient patient) {
    return patient.getName().stream()
        .filter(HumanName::hasFamily)
        .map(n -> n.getFamily().toLowerCase())
        .collect(Collectors.toSet());
  }

  /** The member id of the request, safe for a log line: no control characters, at most 64 characters. */
  public static String memberIdOf(Coverage coverage) {
    String raw = StringUtils.isNotBlank(coverage.getSubscriberId()) ? coverage.getSubscriberId()
        : coverage.getIdentifier().stream().map(Identifier::getValue).filter(StringUtils::isNotBlank).findFirst().orElse("(none)");
    return StringUtils.left(raw.replaceAll("\\p{Cntrl}", ""), 64);
  }

}
