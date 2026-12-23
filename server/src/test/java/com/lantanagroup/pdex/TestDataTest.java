package com.lantanagroup.pdex;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import org.hl7.fhir.instance.model.api.IBaseResource;
import org.hl7.fhir.r4.model.Identifier;
import org.hl7.fhir.r4.model.Provenance;
import org.hl7.fhir.r4.model.Reference;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;

import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.context.RuntimeResourceDefinition;

class TestDataTest {

  private static final String MEMBER = "Patient/member-1";

  private static final FhirContext CTX = FhirContext.forR4Cached();

  private static List<DataFile> files;
  private static Map<String, IBaseResource> resourcesByReference;

  private record DataFile(String name, IBaseResource resource) {
    String type() {
      return CTX.getResourceType(resource);
    }

    String id() {
      return resource.getIdElement().getIdPart();
    }

    String reference() {
      return type() + "/" + id();
    }
  }

  @BeforeAll
  static void loadFiles() throws IOException {
    files = new ArrayList<>();
    for (Resource file : new PathMatchingResourcePatternResolver().getResources("classpath*:test-data/*.json")) {
      try (InputStream in = file.getInputStream()) {
        files.add(new DataFile(file.getFilename(), CTX.newJsonParser().parseResource(in)));
      }
    }
    resourcesByReference = files.stream().collect(Collectors.toMap(DataFile::reference, DataFile::resource));
  }

  @Test
  void noResourceHasTheIdOfAnIgExample() throws IOException {
    for (Resource file : new PathMatchingResourcePatternResolver().getResources("classpath*:ig-examples/*.json")) {
      try (InputStream in = file.getInputStream()) {
        IBaseResource example = CTX.newJsonParser().parseResource(in);
        String reference = CTX.getResourceType(example) + "/" + example.getIdElement().getIdPart();
        assertFalse(resourcesByReference.containsKey(reference), reference + " is in ig-examples and in test-data");
      }
    }
  }

  @Test
  void eachReferenceNamesAResourceOfTheDirectory() {
    for (DataFile file : files) {
      for (Reference reference : CTX.newTerser().getAllPopulatedChildElementsOfType(file.resource(), Reference.class)) {
        if (reference.hasReference()) {
          assertTrue(resourcesByReference.containsKey(reference.getReference()),
              file.name() + " refers to " + reference.getReference());
        }
      }
    }
  }

  @Test
  void eachNpiNamesOneResource() {
    Map<String, List<String>> resourcesByNpi = files.stream()
        .filter(file -> CTX.getResourceDefinition(file.resource()).getChildByName("identifier") != null)
        .flatMap(file -> CTX.newTerser().getValues(file.resource(), "identifier", Identifier.class).stream()
            .filter(identifier -> "http://hl7.org/fhir/sid/us-npi".equals(identifier.getSystem()))
            .map(identifier -> Map.entry(identifier.getValue(), file.reference())))
        .collect(Collectors.groupingBy(Map.Entry::getKey, TreeMap::new,
            Collectors.mapping(Map.Entry::getValue, Collectors.toList())));
    assertFalse(resourcesByNpi.isEmpty());
    resourcesByNpi.values().removeIf(references -> references.size() == 1);
    assertEquals(Map.of(), resourcesByNpi);
  }

  @Test
  void eachProvenanceTargetIsARecordOfTheMember() {
    for (DataFile file : filesOfType("Provenance")) {
      for (Reference target : ((Provenance) file.resource()).getTarget()) {
        IBaseResource record = resourcesByReference.get(target.getReference());
        assertNotNull(record, file.name() + " targets " + target.getReference());
        assertEquals(MEMBER, patientOf(record), file.name() + " targets " + target.getReference());
      }
    }
  }

  @Test
  void eachClinicalRecordIsTargetedByAProvenance() {
    Set<String> targets = provenanceTargets().collect(Collectors.toSet());
    for (String type : List.of("Encounter", "Condition", "MedicationRequest", "MedicationDispense")) {
      for (DataFile file : filesOfType(type)) {
        assertTrue(targets.contains(file.reference()), file.name() + " has no Provenance");
      }
    }
  }

  private static Stream<String> provenanceTargets() {
    return filesOfType("Provenance").stream()
        .flatMap(file -> ((Provenance) file.resource()).getTarget().stream())
        .map(Reference::getReference);
  }

  private static List<DataFile> filesOfType(String type) {
    return files.stream().filter(file -> file.type().equals(type)).toList();
  }

  private static String patientOf(IBaseResource resource) {
    RuntimeResourceDefinition definition = CTX.getResourceDefinition(resource);
    return Stream.of("patient", "subject")
        .filter(name -> definition.getChildByName(name) != null)
        .flatMap(name -> CTX.newTerser().getValues(resource, name, Reference.class).stream())
        .map(Reference::getReference)
        .findFirst()
        .orElse(null);
  }
}
