package com.lantanagroup.pdex.providermembermatch;

import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;

import org.hl7.fhir.r4.model.CodeableConcept;
import org.hl7.fhir.r4.model.Coding;
import org.hl7.fhir.r4.model.Group;
import org.junit.jupiter.api.Test;

import com.lantanagroup.pdex.bulkmembermatch.BulkMemberMatchStep;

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

}
