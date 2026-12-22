package com.lantanagroup.pdex.export;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import ca.uhn.fhir.rest.server.exceptions.InvalidRequestException;

class DavinciDataExportRequestTest {

  @Test
  void aCommaStartsAQueryOnlyBeforeATypeAndQuestionMark() {
    assertEquals(List.of("Observation?code=a,b", "MedicationRequest?status=active"),
        DavinciDataExportRequest.splitTypeFilters(List.of("Observation?code=a,b,MedicationRequest?status=active")));
  }

  @Test
  void repeatedValuesAreJoined() {
    assertEquals(List.of("Observation?code=a", "Observation?code=b", "Condition?clinical-status=active"),
        DavinciDataExportRequest.splitTypeFilters(List.of("Observation?code=a,Observation?code=b",
            "Condition?clinical-status=active")));
  }

  @Test
  void aValueWithAUrlInItIsOneQuery() {
    assertEquals(List.of("Observation?code=http://loinc.org|1,http://loinc.org|2"),
        DavinciDataExportRequest.splitTypeFilters(List.of("Observation?code=http://loinc.org|1,http://loinc.org|2")));
  }

  @Test
  void acceptedQueryGivesItsType() {
    assertEquals("Observation", DavinciDataExportRequest.checkTypeFilter(
        "Observation?code=http://loinc.org|1&_tag=x&_profile:below=y&_id=1&_security=s&_source=z",
        DavinciDataExportRequest.ALL_TYPES));
  }

  @ParameterizedTest
  @ValueSource(strings = {
      "Observation", "?code=1", "Group?name=x", "Consent?status=active", "Observation?", "Observation?code=",
      "Observation?_lastUpdated=gt2026-01-01", "Observation?_count=5", "Observation?_include=Observation:subject",
      "Observation?_sort=date", "Observation?_elements=id", "Observation?_unknown=1",
      "Observation?%5Finclude=Observation:subject", "Observation?_INCLUDE=Observation:subject",
      "Patient?_revinclude=Provenance:target", "Patient?%5Frevinclude=Provenance:target", "Patient?_RevInclude=Provenance:target",
      "Patient?_has:Observation:subject:code=1", "Patient?%5Fhas:Observation:subject:code=1", "Patient?_HAS:Observation:subject:code=1"})
  void queryThatTheExportCannotUseIsRefused(String query) {
    InvalidRequestException e = assertThrows(InvalidRequestException.class,
        () -> DavinciDataExportRequest.checkTypeFilter(query, DavinciDataExportRequest.ALL_TYPES));
    assertTrue(e.getMessage().startsWith("_typeFilter: "), e.getMessage());
  }

  @Test
  void queryForATypeThatIsNotExportedIsRefused() {
    assertThrows(InvalidRequestException.class,
        () -> DavinciDataExportRequest.checkTypeFilter("Observation?code=1", List.of("Condition")));
  }

  @Test
  void noTypeGivesAllTypes() {
    assertEquals(DavinciDataExportRequest.ALL_TYPES, DavinciDataExportRequest.resourceTypes(List.of(), DavinciDataExportRequest.ALL_TYPES));
    assertEquals(28, DavinciDataExportRequest.ALL_TYPES.size());
  }

  @Test
  void repeatedTypeValuesAreJoinedInTheOrderOfAllTypes() {
    assertEquals(List.of("Condition", "Patient", "Provenance"),
        DavinciDataExportRequest.resourceTypes(List.of("Provenance,Patient", "Condition"), DavinciDataExportRequest.ALL_TYPES));
  }

  @Test
  void unknownTypeAndOnlySupportingTypesAreRefused() {
    assertThrows(InvalidRequestException.class, () -> DavinciDataExportRequest.resourceTypes(List.of("Consent"), DavinciDataExportRequest.ALL_TYPES));
    assertThrows(InvalidRequestException.class,
        () -> DavinciDataExportRequest.resourceTypes(List.of("Organization,Practitioner"), DavinciDataExportRequest.ALL_TYPES));
    assertEquals(List.of("Coverage", "Organization"),
        DavinciDataExportRequest.resourceTypes(List.of("Organization,Coverage"), DavinciDataExportRequest.ALL_TYPES));
  }

  @Test
  void noTypeGivesTheDefaultTypesAndTheyMustHoldAMemberType() {
    assertEquals(List.of("Coverage", "Group"),
        DavinciDataExportRequest.resourceTypes(List.of(), List.of("Coverage", "Group")));
    InvalidRequestException e = assertThrows(InvalidRequestException.class,
        () -> DavinciDataExportRequest.resourceTypes(List.of(), List.of("Organization")));
    assertTrue(e.getMessage().startsWith("Organization are exported only"), e.getMessage());
  }

  @Test
  void uncoveredTypesOfTypeAndTypeFilterAreNamedOnce() {
    assertEquals(List.of("Condition", "Observation", "Encounter"),
        DavinciDataExportRequest.uncoveredTypes(List.of("Patient, Condition", "Observation,Condition"),
            List.of("Encounter?status=finished", "Patient?_id=1", "Observation?code=1", "no-question-mark"),
            type -> type.equals("Patient")));
    assertEquals(List.of(), DavinciDataExportRequest.uncoveredTypes(List.of("Patient"), List.of(), type -> true));
  }

  @Test
  void blankTypeNamesAreNotNamedAsUncovered() {
    assertEquals(List.of("Observation"), DavinciDataExportRequest.uncoveredTypes(
        List.of(",Patient, ,Observation"), List.of(), type -> type.equals("Patient")));
  }

}
