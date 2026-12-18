package com.lantanagroup.pdex.export;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.Map;
import java.util.Set;

import org.hl7.fhir.r4.model.Condition;
import org.hl7.fhir.r4.model.Coverage;
import org.hl7.fhir.r4.model.Device;
import org.hl7.fhir.r4.model.ExplanationOfBenefit;
import org.hl7.fhir.r4.model.IdType;
import org.hl7.fhir.r4.model.Identifier;
import org.hl7.fhir.r4.model.Observation;
import org.hl7.fhir.r4.model.Organization;
import org.hl7.fhir.r4.model.Reference;
import org.hl7.fhir.r4.model.RelatedPerson;
import org.junit.jupiter.api.Test;

import com.lantanagroup.pdex.common.ServerReference;

import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.api.dao.IFhirResourceDao;
import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.api.server.SystemRequestDetails;
import ca.uhn.fhir.rest.server.exceptions.ResourceGoneException;
import ca.uhn.fhir.rest.server.exceptions.ResourceNotFoundException;

class RecordOwnersTest {

  private final FhirContext ctx = FhirContext.forR4Cached();
  private final DaoRegistry daoRegistry = mock(DaoRegistry.class);
  private final RecordOwners owners = new RecordOwners(ctx, daoRegistry, new SystemRequestDetails(), "http://local.example.org/fhir");

  @Test
  void onlyPatientsAreOwners() {
    Coverage coverage = new Coverage();
    coverage.setBeneficiary(new Reference("Patient/a"));
    coverage.setSubscriber(new Reference("Patient/b"));
    coverage.setPolicyHolder(new Reference("Organization/payer-b"));
    coverage.addPayor(new Reference("Organization/payer-a"));
    assertEquals(Set.of("Patient/a", "Patient/b"), owners.of(coverage));

    Observation observation = new Observation();
    observation.setSubject(new Reference("Patient/a"));
    observation.addPerformer(new Reference("Practitioner/practitioner-1"));
    assertEquals(Set.of("Patient/a"), owners.of(observation));

    ExplanationOfBenefit claim = new ExplanationOfBenefit();
    claim.setPatient(new Reference("Patient/a"));
    claim.getPayee().setParty(new Reference("Organization/provider-a"));
    assertEquals(Set.of("Patient/a"), owners.of(claim));
  }

  @Test
  void devicePatientIsAnOwner() {
    Device device = new Device();
    device.setPatient(new Reference("Patient/b"));
    assertEquals(Set.of("Patient/b"), owners.of(device));
    device.setPatient(new Reference("http://local.example.org/fhir/Patient/b"));
    assertEquals(Set.of("Patient/b"), owners.of(device));
  }

  @Test
  void identifierReferenceOfTypePatientOrRelatedPersonCannotBeKnown() {
    Identifier identifier = new Identifier().setSystem("s").setValue("1");
    assertNull(owners.ofReference(new Reference().setType("Patient").setIdentifier(identifier), Map.of()));
    assertNull(owners.ofReference(new Reference().setType("http://hl7.org/fhir/StructureDefinition/RelatedPerson")
        .setIdentifier(identifier), Map.of()));
    assertEquals(Set.of(), owners.ofReference(new Reference().setType("Organization").setIdentifier(identifier), Map.of()));
    assertEquals(Set.of(), owners.ofReference(new Reference().setType("Practitioner").setIdentifier(identifier), Map.of()));
  }

  @Test
  void referenceWithTheBaseOfThisServerIsLocal() {
    assertEquals(Set.of("Patient/a"),
        owners.ofReference(new Reference("http://local.example.org/fhir/Coverage/c"), Map.of("Coverage/c", Set.of("Patient/a"))));
    assertEquals(Set.of("Patient/x"), owners.ofReference(new Reference("http://local.example.org/fhir/Patient/x"), Map.of()));
    assertEquals("Patient/x", ServerReference.local("http://local.example.org/fhir/Patient/x", "http://local.example.org/fhir"));
    assertEquals("http://other.example.org/fhir/Patient/x",
        ServerReference.local("http://other.example.org/fhir/Patient/x", "http://local.example.org/fhir"));
    assertEquals("http://local.example.org/fhirx/Patient/x",
        ServerReference.local("http://local.example.org/fhirx/Patient/x", "http://local.example.org/fhir"));
    assertEquals("/Organization/payer-a", ServerReference.local("/Organization/payer-a", ""));
  }

  @Test
  void containedSubscriberIsNoOwner() {
    Coverage coverage = new Coverage();
    RelatedPerson parent = new RelatedPerson();
    parent.setId("parent");
    coverage.addContained(parent);
    coverage.setBeneficiary(new Reference("Patient/a"));
    coverage.setSubscriber(new Reference("#parent"));
    assertEquals(Set.of("Patient/a"), owners.of(coverage));
  }

  @Test
  void referenceThatNamesNoRecordHasNoOwner() {
    assertEquals(Set.of(), owners.ofReference(new Reference().setIdentifier(new Identifier().setSystem("s").setValue("1")), Map.of()));
    assertEquals(Set.of(), owners.ofReference(new Reference().setDisplay("Someone"), Map.of()));
    assertEquals(Set.of(), owners.ofReference(new Reference("#contained"), Map.of()));
  }

  @Test
  void knownRecordAndPatient() {
    assertEquals(Set.of("Patient/a", "Patient/b"),
        owners.ofReference(new Reference("Coverage/c/_history/2"), Map.of("Coverage/c", Set.of("Patient/a", "Patient/b"))));
    assertEquals(Set.of("Patient/x"), owners.ofReference(new Reference("Patient/x"), Map.of()));
  }

  @Test
  @SuppressWarnings("unchecked")
  void recordWithNoPatientHasNoOwner() {
    when(daoRegistry.isResourceTypeSupported("Organization")).thenReturn(true);
    IFhirResourceDao<Organization> dao = mock(IFhirResourceDao.class);
    Organization organization = new Organization();
    organization.setId("Organization/payer-a");
    when(dao.read(any(IdType.class), any(RequestDetails.class))).thenReturn(organization);
    doReturn(dao).when(daoRegistry).getResourceDao("Organization");
    assertEquals(Set.of(), owners.ofReference(new Reference("Organization/payer-a"), Map.of()));
  }

  @Test
  @SuppressWarnings("unchecked")
  void ownersThatCannotBeKnownAreNull() {
    assertNull(owners.ofReference(new Reference("http://other.example.org/fhir/Condition/c1"), Map.of()));
    assertNull(owners.ofReference(new Reference("urn:uuid:5f4c3b1e-0000-4000-8000-000000000001"), Map.of()));
    when(daoRegistry.isResourceTypeSupported("Condition")).thenReturn(true);
    IFhirResourceDao<Condition> dao = mock(IFhirResourceDao.class);
    when(dao.read(any(IdType.class), any(RequestDetails.class)))
        .thenThrow(new ResourceGoneException("deleted"))
        .thenThrow(new ResourceNotFoundException("unknown"));
    doReturn(dao).when(daoRegistry).getResourceDao("Condition");
    assertNull(owners.ofReference(new Reference("Condition/deleted"), Map.of()));
    assertNull(owners.ofReference(new Reference("Condition/unknown"), Map.of()));
    when(daoRegistry.isResourceTypeSupported("Basic")).thenReturn(false);
    assertNull(owners.ofReference(new Reference("Basic/b1"), Map.of()));
  }

}
