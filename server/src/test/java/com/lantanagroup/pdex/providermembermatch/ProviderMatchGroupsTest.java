package com.lantanagroup.pdex.providermembermatch;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.Date;
import java.util.List;

import org.hl7.fhir.r4.model.CodeableConcept;
import org.hl7.fhir.r4.model.Coding;
import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.Identifier;
import org.hl7.fhir.r4.model.OperationOutcome.IssueType;
import org.hl7.fhir.r4.model.Patient;
import org.hl7.fhir.r4.model.Reference;
import org.junit.jupiter.api.Test;

import com.lantanagroup.pdex.bulkmembermatch.BulkMemberMatchStep;
import com.lantanagroup.pdex.common.ProviderAccessOwner;
import com.lantanagroup.pdex.providermembermatch.ProviderMatchGroups.Evaluated;
import com.lantanagroup.pdex.providermembermatch.ProviderMemberEvaluator.Bucket;
import com.lantanagroup.pdex.providermembermatch.ProviderMemberEvaluator.Outcome;

class ProviderMatchGroupsTest {

  @Test
  void wrapRejectsAGroupWithAnUnknownResultCode() {
    Group group = new Group().setCode(new CodeableConcept().addCoding(
        new Coding(BulkMemberMatchStep.MULTI_MEMBER_MATCH_RESULT_CODESYSTEM, "other", null)));
    assertThrows(IllegalStateException.class, () -> ProviderMatchGroups.wrap(List.of(group)));
  }

  @Test
  void wrapRejectsAGroupWithoutAResultCode() {
    assertThrows(IllegalStateException.class, () -> ProviderMatchGroups.wrap(List.of(new Group())));
  }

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

}
