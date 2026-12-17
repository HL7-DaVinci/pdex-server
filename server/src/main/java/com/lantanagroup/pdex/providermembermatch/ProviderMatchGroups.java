package com.lantanagroup.pdex.providermembermatch;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;

import org.hl7.fhir.r4.model.CodeableConcept;
import org.hl7.fhir.r4.model.Coding;
import org.hl7.fhir.r4.model.Extension;
import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.Group.GroupType;
import org.hl7.fhir.r4.model.Identifier;
import org.hl7.fhir.r4.model.Parameters;
import org.hl7.fhir.r4.model.Patient;
import org.hl7.fhir.r4.model.Period;
import org.hl7.fhir.r4.model.Reference;

import com.lantanagroup.pdex.bulkmembermatch.BulkMemberMatchStep;
import com.lantanagroup.pdex.providermembermatch.ProviderMemberEvaluator.Bucket;
import com.lantanagroup.pdex.providermembermatch.ProviderMemberEvaluator.Outcome;

/** Builds the result Groups of a $provider-member-match job. */
public final class ProviderMatchGroups {

  public static final String MATCH_PROFILE = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-provider-member-match";
  public static final String NO_MATCH_PROFILE = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-provider-member-no-match";

  public static final String OPT_OUT_PROFILE = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-member-opt-out";
  private static final String OPT_OUT_SCOPE_SYSTEM = "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/opt-out-scope";

  public static final String RESULT_PARAMETERS_PROFILE =
      "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/provider-parameters-multi-member-match-bundle-out";

  public record Evaluated(Patient submittedPatient, Outcome outcome) {}

  private ProviderMatchGroups() {}

  /** Returns the Groups to emit, matched first. The matched Group is always returned. */
  public static List<Group> build(List<Evaluated> members, Identifier requester, Reference payer, Date now) {
    Group matched = newGroup(MATCH_PROFILE, "match", "Matched", "Matched Members", requester, payer);
    if (requester != null) {
      matched.addCharacteristic()
          .setCode(concept("match", "Matched"))
          .setValue(new Reference().setIdentifier(requester))
          .setExclude(false)
          .setPeriod(new Period().setStart(now));
    }
    Group nonMatched = newGroup(NO_MATCH_PROFILE, "nomatch", "Not Matched", "Non Matched Members", requester, payer);

    Group optOut = new Group()
        .setActive(true)
        .setType(GroupType.PERSON)
        .setActual(true)
        .setCode(concept("consentconstraint", "Consent Constraint"))
        .setManagingEntity(payer);
    optOut.getMeta().addProfile(OPT_OUT_PROFILE);
    optOut.addCharacteristic()
        .setCode(concept("consentconstraint", "Consent Constraint"))
        .setValue(new CodeableConcept().addCoding(new Coding(OPT_OUT_SCOPE_SYSTEM, "purpose-specific", null)))
        .setExclude(false);

    int index = 0;
    for (Evaluated member : members) {
      index++;
      Outcome outcome = member.outcome();
      if (outcome.bucket() == Bucket.CONSENT_CONSTRAINED) {
        addStoredMemberOnce(optOut, outcome.patientId());
        continue;
      }
      Group target = outcome.bucket() == Bucket.MATCHED ? matched : nonMatched;
      // The stored Patient is one member of the matched Group, so the second submitted copy is not contained.
      if (outcome.bucket() == Bucket.MATCHED && hasMember(target, outcome.patientId())) {
        continue;
      }

      Patient contained = member.submittedPatient().copy();
      contained.getMeta().setVersionId(null).setLastUpdated(null);
      contained.getMeta().getSecurity().clear();
      contained.getContained().clear();
      String submittedId = contained.getIdElement().getIdPart();
      String baseId = submittedId != null ? submittedId : "member-" + index;
      String containedId = baseId;
      for (int suffix = 1; containsId(target, containedId); suffix++) {
        containedId = baseId + "-" + suffix;
      }
      contained.setId(containedId);
      target.addContained(contained);

      Reference entity = new Reference(outcome.bucket() == Bucket.MATCHED ? outcome.patientId() : "#" + containedId);
      entity.addExtension(new Extension(BulkMemberMatchStep.MATCH_PARAMETERS_EXTENSION, new Reference("#" + containedId)));
      target.addMember().setEntity(entity);
    }

    List<Group> groups = new ArrayList<>();
    groups.add(matched);
    if (nonMatched.hasMember()) {
      groups.add(nonMatched);
    }
    if (optOut.hasMember()) {
      optOut.setQuantity(optOut.getMember().size());
      groups.add(optOut);
    }
    return groups;
  }

  /** Returns one Parameters that holds each Group under the parameter name of its result code. */
  public static Parameters wrap(List<Group> groups) {
    Parameters parameters = new Parameters();
    parameters.getMeta().addProfile(RESULT_PARAMETERS_PROFILE);
    for (Group group : groups) {
      parameters.addParameter().setName(parameterName(group)).setResource(group);
    }
    return parameters;
  }

  private static String parameterName(Group group) {
    String code = group.getCode().getCoding().stream()
        .filter(c -> BulkMemberMatchStep.MULTI_MEMBER_MATCH_RESULT_CODESYSTEM.equals(c.getSystem()))
        .map(Coding::getCode)
        .findFirst()
        .orElse("");
    return switch (code) {
      case "match" -> "MatchedMembers";
      case "nomatch" -> "NonMatchedMembers";
      case "consentconstraint" -> "ConsentConstrainedMembers";
      default -> throw new IllegalStateException("Group has no known member match result code: " + code);
    };
  }

  private static boolean containsId(Group group, String id) {
    return group.getContained().stream().anyMatch(c -> id.equals(c.getIdElement().getIdPart().replaceFirst("^#", "")));
  }

  private static boolean hasMember(Group group, String patientId) {
    return group.getMember().stream().anyMatch(m -> patientId.equals(m.getEntity().getReference()));
  }

  private static void addStoredMemberOnce(Group group, String patientId) {
    if (!hasMember(group, patientId)) {
      group.addMember().setEntity(new Reference(patientId));
    }
  }

  private static Group newGroup(String profile, String code, String display, String name, Identifier requester, Reference payer) {
    Group group = new Group()
        .setType(GroupType.PERSON)
        .setActual(true)
        .setCode(concept(code, display))
        .setName(name)
        .setManagingEntity(payer);
    group.getMeta().addProfile(profile);
    if (requester != null) {
      group.addIdentifier(requester);
    }
    return group;
  }

  private static CodeableConcept concept(String code, String display) {
    return new CodeableConcept().addCoding(
        new Coding(BulkMemberMatchStep.MULTI_MEMBER_MATCH_RESULT_CODESYSTEM, code, display));
  }

}
