package com.lantanagroup.pdex.providermembermatch;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.List;

import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.Identifier;
import org.hl7.fhir.r4.model.OperationOutcome.IssueType;
import org.hl7.fhir.r4.model.Parameters.ParametersParameterComponent;
import org.hl7.fhir.r4.model.Patient;
import org.hl7.fhir.r4.model.Reference;
import org.junit.jupiter.api.Test;

import com.lantanagroup.pdex.common.ProviderAccessOwner;
import com.lantanagroup.pdex.providermembermatch.ProviderMatchGroups.Evaluated;
import com.lantanagroup.pdex.providermembermatch.ProviderMemberEvaluator.Bucket;
import com.lantanagroup.pdex.providermembermatch.ProviderMemberEvaluator.Outcome;

class ProviderMatchGroupsTest {

  private static final String MATCH_PARAMETERS_EXTENSION =
      "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/base-ext-match-parameters";
  private static final Identifier NPI = new Identifier().setSystem("http://hl7.org/fhir/sid/us-npi").setValue("1999900024");

  private static List<Evaluated> oneOfEachBucket() {
    return List.of(
        new Evaluated(new Patient(), new Outcome(Bucket.MATCHED, "Patient/m")),
        new Evaluated(new Patient(), Outcome.notMatched(IssueType.NOTFOUND, "birth date differs")),
        new Evaluated(new Patient(), new Outcome(Bucket.CONSENT_CONSTRAINED, "Patient/o")));
  }

  private static List<String> identifiers(Group group) {
    return group.getIdentifier().stream().map(i -> i.getSystem() + "|" + i.getValue()).toList();
  }

  @Test
  void ownerIsOnEachGroupAndIsTheRequesterOfTheMatchedGroup() {
    List<Group> groups = ProviderMatchGroups.build(oneOfEachBucket(), NPI, new Reference("Organization/p"), new Date(),
        ProviderAccessOwner.identifier("urn:org:a"));

    assertEquals(3, groups.size());
    String owner = ProviderAccessOwner.IDENTIFIER_SYSTEM + "|urn:org:a";
    String npi = NPI.getSystem() + "|" + NPI.getValue();
    assertEquals(List.of(owner, npi), identifiers(groups.get(0)));
    assertEquals(List.of(owner, npi), identifiers(groups.get(1)));
    assertEquals(List.of(owner), identifiers(groups.get(2)));
    Identifier requester = ((Reference) groups.get(0).getCharacteristicFirstRep().getValue()).getIdentifier();
    assertEquals(ProviderAccessOwner.IDENTIFIER_SYSTEM, requester.getSystem());
    assertEquals("urn:org:a", requester.getValue());
  }

  @Test
  void ownerWithNoAttestationNpiIsStillTheRequesterOfTheMatchedGroup() {
    List<Group> groups = ProviderMatchGroups.build(oneOfEachBucket(), null, new Reference("Organization/p"), new Date(),
        ProviderAccessOwner.identifier("urn:org:a"));

    assertEquals(List.of(ProviderAccessOwner.IDENTIFIER_SYSTEM + "|urn:org:a"), identifiers(groups.get(0)));
    assertEquals("urn:org:a",
        ((Reference) groups.get(0).getCharacteristicFirstRep().getValue()).getIdentifier().getValue());
  }

  @Test
  void noOwnerKeepsTheAttestationNpiAsTheOnlyRequester() {
    List<Group> groups = ProviderMatchGroups.build(oneOfEachBucket(), NPI, new Reference("Organization/p"), new Date(),
        null);

    String npi = NPI.getSystem() + "|" + NPI.getValue();
    assertEquals(List.of(npi), identifiers(groups.get(0)));
    assertEquals(List.of(npi), identifiers(groups.get(1)));
    assertEquals(List.of(), identifiers(groups.get(2)));
    assertEquals(NPI.getValue(),
        ((Reference) groups.get(0).getCharacteristicFirstRep().getValue()).getIdentifier().getValue());
  }

  @Test
  void eachMemberNamesItsOwnContainedPatient() {
    // A member with no id gets the id "member-" with its position, and that can be the submitted id of another member.
    for (List<String> ids : List.of(List.of("same", "same"), Arrays.asList(null, "member-1"),
        Arrays.asList("member-2", null), Arrays.<String>asList(null, null))) {
      Group nonMatched = ProviderMatchGroups.build(List.of(notMatched(ids.get(0), "One"), notMatched(ids.get(1), "Two")), null,
          new Reference("Organization/p"), new Date(), null).get(1);

      List<String> families = new ArrayList<>();
      for (Group.GroupMemberComponent member : nonMatched.getMember()) {
        String reference = member.getEntity().getReference();
        assertEquals(reference,
            ((Reference) member.getEntity().getExtensionByUrl(MATCH_PARAMETERS_EXTENSION).getValue()).getReference());
        nonMatched.getContained().stream()
            .filter(c -> reference.equals("#" + c.getIdElement().getIdPart().replaceFirst("^#", "")))
            .forEach(c -> families.add(((Patient) c).getNameFirstRep().getFamily()));
      }
      assertEquals(List.of("One", "Two"), families, ids.toString());
    }
  }

  private static Evaluated notMatched(String submittedId, String family) {
    Patient submitted = new Patient();
    submitted.setId(submittedId);
    submitted.addName().setFamily(family);
    return new Evaluated(submitted, Outcome.notMatched(IssueType.NOTFOUND, "birth date differs"));
  }

  @Test
  void patientThatMatchesTwiceIsOneMember() {
    Evaluated matched = new Evaluated(new Patient(), new Outcome(Bucket.MATCHED, "Patient/m"));
    Group group = ProviderMatchGroups.build(List.of(matched, matched), null, new Reference("Organization/p"), new Date(),
        null).get(0);

    assertEquals(1, group.getMember().size());
    assertEquals(1, group.getContained().size());
    assertEquals("#" + group.getContained().get(0).getIdElement().getIdPart().replaceFirst("^#", ""),
        ((Reference) group.getMemberFirstRep().getEntity().getExtensionFirstRep().getValue()).getReference());
  }

  @Test
  void wrapNamesEachGroupByItsResultCode() {
    // With no match, the matched Group has no member and is still in the result.
    List<Evaluated> onlyOptedOut = List.of(oneOfEachBucket().get(2));
    List<Group> groups = ProviderMatchGroups.build(onlyOptedOut, null, new Reference("Organization/p"), new Date(), null);

    assertEquals(List.of("MatchedMembers", "ConsentConstrainedMembers"),
        ProviderMatchGroups.wrap(groups).getParameter().stream().map(ParametersParameterComponent::getName).toList());
  }

}
