package com.lantanagroup.pdex.providermembermatch;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

import org.hl7.fhir.instance.model.api.IIdType;
import org.hl7.fhir.r4.model.Consent;
import org.hl7.fhir.r4.model.Coverage;
import org.hl7.fhir.r4.model.DateType;
import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.OperationOutcome.IssueType;
import org.hl7.fhir.r4.model.Organization;
import org.hl7.fhir.r4.model.Patient;
import org.hl7.fhir.r4.model.Practitioner;
import org.hl7.fhir.r4.model.Reference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import com.lantanagroup.pdex.providermembermatch.ProviderMemberEvaluator.Bucket;

import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.api.dao.IFhirResourceDao;
import ca.uhn.fhir.jpa.searchparam.SearchParameterMap;
import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.server.SimpleBundleProvider;
import ca.uhn.fhir.rest.server.exceptions.InternalErrorException;
import ca.uhn.fhir.rest.server.exceptions.ResourceGoneException;
import ca.uhn.fhir.rest.server.exceptions.ResourceNotFoundException;

class ProviderMemberEvaluatorTest {

  private static final String NPI_SYSTEM = "http://hl7.org/fhir/sid/us-npi";
  private static final String NPI = "1234567893";
  private static final String PAYER_NPI = "1999900016";
  private static final String BASE = "http://a.example/fhir";
  private static final String ATTRIBUTION_SYSTEM = "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/PdexMemberAttributionCS";

  private final DaoRegistry daoRegistry = mock(DaoRegistry.class);
  private final IFhirResourceDao<Coverage> coverageDao = dao();
  private final IFhirResourceDao<Practitioner> practitionerDao = dao();
  private final Group list = new Group();
  private final Coverage stored = new Coverage();

  @BeforeEach
  void setUp() {
    Organization payer = new Organization();
    payer.setId("Organization/payer-a");
    payer.addType().addCoding().setSystem("http://terminology.hl7.org/CodeSystem/organization-type").setCode("pay");
    payer.addIdentifier().setSystem(NPI_SYSTEM).setValue(PAYER_NPI);
    IFhirResourceDao<Organization> organizationDao = dao();
    when(organizationDao.read(any(IIdType.class), any(RequestDetails.class))).thenReturn(payer);

    stored.setStatus(Coverage.CoverageStatus.ACTIVE);
    stored.addPayor(new Reference("Organization/payer-a"));
    stored.setBeneficiary(new Reference("Patient/p1"));
    when(coverageDao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
        .thenReturn(new SimpleBundleProvider(List.of(stored)));

    IFhirResourceDao<Patient> patientDao = dao();
    when(patientDao.read(any(IIdType.class), any(RequestDetails.class))).thenReturn(member());

    IFhirResourceDao<Consent> consentDao = dao();
    when(consentDao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
        .thenReturn(new SimpleBundleProvider(List.of()));

    list.getMeta().addProfile("http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/pdex-treatment-relationship");
    list.setManagingEntity(new Reference("Organization/payer-a"));
    list.addCharacteristic().setExclude(false).setValue(new Reference("Patient/p1"))
        .getCode().addCoding().setSystem(ATTRIBUTION_SYSTEM).setCode("pdex-member");
    list.addMember().setEntity(new Reference("Practitioner/dr1"));
    IFhirResourceDao<Group> groupDao = dao();
    when(groupDao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
        .thenReturn(new SimpleBundleProvider(List.of(list)));

    doReturn(organizationDao).when(daoRegistry).getResourceDao(Organization.class);
    doReturn(coverageDao).when(daoRegistry).getResourceDao(Coverage.class);
    doReturn(patientDao).when(daoRegistry).getResourceDao(Patient.class);
    doReturn(consentDao).when(daoRegistry).getResourceDao(Consent.class);
    doReturn(groupDao).when(daoRegistry).getResourceDao(Group.class);
    doReturn(practitionerDao).when(daoRegistry).getResourceDao("Practitioner");
    when(daoRegistry.isResourceTypeSupported(anyString())).thenReturn(false);
    when(daoRegistry.isResourceTypeSupported("Practitioner")).thenReturn(true);
  }

  @Test
  void searchLimitPropagatesOutOfEvaluate() {
    List<Coverage> tooMany = new ArrayList<>();
    for (int i = 0; i < 1000; i++) {
      tooMany.add(new Coverage());
    }
    when(coverageDao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
        .thenReturn(new SimpleBundleProvider(tooMany));

    IllegalStateException e = assertThrows(IllegalStateException.class, this::evaluate);
    assertTrue(e.getMessage().contains("limit of 1000"), e.getMessage());
  }

  @Test
  void readPractitionerWithNpiIsMatched() {
    Practitioner practitioner = new Practitioner();
    practitioner.addIdentifier().setSystem(NPI_SYSTEM).setValue(NPI);
    when(practitionerDao.read(any(IIdType.class), any(RequestDetails.class))).thenReturn(practitioner);

    assertEquals(Bucket.MATCHED, evaluate().bucket());
  }

  @Test
  void practitionerNotFoundOrGoneIsNotMatched() {
    when(practitionerDao.read(any(IIdType.class), any(RequestDetails.class)))
        .thenThrow(new ResourceNotFoundException("Practitioner/dr1"))
        .thenThrow(new ResourceGoneException("Practitioner/dr1"));

    assertEquals(Bucket.NOT_MATCHED, evaluate().bucket());
    assertEquals(Bucket.NOT_MATCHED, evaluate().bucket());
  }

  @Test
  void otherReadErrorPropagates() {
    when(practitionerDao.read(any(IIdType.class), any(RequestDetails.class)))
        .thenThrow(new InternalErrorException("database down"));

    assertThrows(InternalErrorException.class, this::evaluate);
  }

  @Test
  void unsupportedResourceTypeIsNotMatchedWithoutRead() {
    list.getMemberFirstRep().setEntity(new Reference("Unknown/dr1"));

    assertEquals(Bucket.NOT_MATCHED, evaluate().bucket());
    verify(daoRegistry, never()).getResourceDao("Unknown");
  }

  @Test
  void fullUrlsOfThisServerNameThePayer() {
    Practitioner practitioner = new Practitioner();
    practitioner.addIdentifier().setSystem(NPI_SYSTEM).setValue(NPI);
    when(practitionerDao.read(any(IIdType.class), any(RequestDetails.class))).thenReturn(practitioner);
    stored.getPayor().clear();
    stored.addPayor(new Reference(BASE + "/Organization/payer-a"));
    list.setManagingEntity(new Reference(BASE + "/Organization/payer-a"));

    assertEquals(Bucket.MATCHED, evaluate(BASE + "/Organization/payer-a").bucket());
  }

  @Test
  void storedCoverageThatNamesThePayerOnlyByIdentifierIsMatched() {
    Practitioner practitioner = new Practitioner();
    practitioner.addIdentifier().setSystem(NPI_SYSTEM).setValue(NPI);
    when(practitionerDao.read(any(IIdType.class), any(RequestDetails.class))).thenReturn(practitioner);
    stored.getPayor().clear();
    stored.addPayor().getIdentifier().setSystem(NPI_SYSTEM).setValue(PAYER_NPI);

    assertEquals(Bucket.MATCHED, evaluate().bucket());
  }

  @Test
  void eachIdentityReasonGivesItsCode() {
    assertNotMatched(IssueType.NOTFOUND, "the payor is not the payer of the request",
        evaluate(member(), c -> c.setPayor(new ArrayList<>(List.of(new Reference().setDisplay("Other plan")))), a -> { }));
    assertNotMatched(IssueType.NOTFOUND, "no member id in the submitted Coverage",
        evaluate(member(), c -> c.setSubscriberId(null), a -> { }));

    Patient otherBirthDate = member();
    otherBirthDate.setBirthDateElement(new DateType("1990-05-06"));
    assertNotMatched(IssueType.NOTFOUND, "birth date differs", evaluate(otherBirthDate, c -> { }, a -> { }));
    Patient otherFamily = member();
    otherFamily.getNameFirstRep().setFamily("Roe");
    assertNotMatched(IssueType.NOTFOUND, "family name differs", evaluate(otherFamily, c -> { }, a -> { }));

    when(coverageDao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
        .thenReturn(new SimpleBundleProvider(List.of(stored, stored.copy())));
    assertNotMatched(IssueType.MULTIPLEMATCHES, "more than one Coverage with this member id for the payer", evaluate());

    stored.setStatus(Coverage.CoverageStatus.CANCELLED);
    when(coverageDao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
        .thenReturn(new SimpleBundleProvider(List.of(stored)));
    assertNotMatched(IssueType.NOTFOUND, "no active Coverage with this member id for the payer", evaluate());
  }

  @Test
  void memberIdWithNoValueIsNoMemberId() {
    assertNotMatched(IssueType.NOTFOUND, "no member id in the submitted Coverage",
        evaluate(member(), c -> c.setSubscriberId("  "), a -> { }));
    assertNotMatched(IssueType.NOTFOUND, "no member id in the submitted Coverage",
        evaluate(member(), c -> c.setSubscriberId(null).addIdentifier().setSystem("http://a.example/member"), a -> { }));
  }

  @Test
  void eachAttestationReasonIsABusinessRule() {
    assertNotMatched(IssueType.BUSINESSRULE, "attestation is not active",
        evaluate(member(), c -> { }, a -> a.setStatus(Consent.ConsentState.INACTIVE)));
    assertNotMatched(IssueType.BUSINESSRULE, "attestation is deny",
        evaluate(member(), c -> { }, a -> a.getProvision().setType(Consent.ConsentProvisionType.DENY)));
    assertNotMatched(IssueType.BUSINESSRULE, "no NPI in the attestation",
        evaluate(member(), c -> { }, a -> a.getPerformer().clear()));
    assertNotMatched(IssueType.BUSINESSRULE, "no NPI in common with the treatment relationship list", evaluate());

    when(daoRegistry.getResourceDao(Group.class).search(any(SearchParameterMap.class), any(RequestDetails.class)))
        .thenReturn(new SimpleBundleProvider(List.of()));
    assertNotMatched(IssueType.BUSINESSRULE, "no treatment relationship list for the member", evaluate());
  }

  @Test
  void listThatDoesNotCountIsNotMatched() {
    Practitioner practitioner = new Practitioner();
    practitioner.addIdentifier().setSystem(NPI_SYSTEM).setValue(NPI);
    when(practitionerDao.read(any(IIdType.class), any(RequestDetails.class))).thenReturn(practitioner);
    assertEquals(Bucket.MATCHED, evaluate().bucket());

    Map<String, Consumer<Group>> changes = Map.of(
        "excluded characteristic", g -> g.getCharacteristicFirstRep().setExclude(true),
        "list of another payer", g -> g.setManagingEntity(new Reference("Organization/payer-c")),
        "list with no payer", g -> g.setManagingEntity(null),
        "list of another member", g -> g.getCharacteristicFirstRep().setValue(new Reference("Patient/p2")),
        "Group with no profile", g -> g.getMeta().getProfile().clear(),
        "inactive list", g -> g.setActive(false),
        "inactive entry", g -> g.getMemberFirstRep().setInactive(true));
    changes.forEach((name, change) -> {
      Group changed = list.copy();
      change.accept(changed);
      when(daoRegistry.getResourceDao(Group.class).search(any(SearchParameterMap.class), any(RequestDetails.class)))
          .thenReturn(new SimpleBundleProvider(List.of(changed)));
      assertEquals(Bucket.NOT_MATCHED, evaluate().bucket(), name);
    });
  }

  private static void assertNotMatched(IssueType code, String reason, ProviderMemberEvaluator.Outcome outcome) {
    assertEquals(Bucket.NOT_MATCHED, outcome.bucket());
    assertEquals(code, outcome.code());
    assertEquals(reason, outcome.reason());
  }

  private ProviderMemberEvaluator.Outcome evaluate() {
    return evaluate("Organization/payer-a");
  }

  private ProviderMemberEvaluator.Outcome evaluate(String payor) {
    return evaluate(member(), c -> c.setPayor(new ArrayList<>(List.of(new Reference(payor)))), a -> { });
  }

  private ProviderMemberEvaluator.Outcome evaluate(Patient submittedMember, Consumer<Coverage> coverageChange,
      Consumer<Consent> attestationChange) {
    Coverage submitted = new Coverage();
    submitted.setSubscriberId("M1");
    submitted.addPayor(new Reference("Organization/payer-a"));
    coverageChange.accept(submitted);
    Consent attestation = new Consent();
    attestation.setStatus(Consent.ConsentState.ACTIVE);
    attestation.addPerformer().getIdentifier().setSystem(NPI_SYSTEM).setValue(NPI);
    attestationChange.accept(attestation);
    return new ProviderMemberEvaluator(daoRegistry, "Organization/payer-a", BASE)
        .evaluate(submittedMember, submitted, attestation);
  }

  private static Patient member() {
    Patient patient = new Patient();
    patient.setId("Patient/p1");
    patient.addName().setFamily("Doe");
    patient.setBirthDateElement(new DateType("1990-05-05"));
    return patient;
  }

  @SuppressWarnings("unchecked")
  private static <T extends org.hl7.fhir.instance.model.api.IBaseResource> IFhirResourceDao<T> dao() {
    return mock(IFhirResourceDao.class);
  }
}
