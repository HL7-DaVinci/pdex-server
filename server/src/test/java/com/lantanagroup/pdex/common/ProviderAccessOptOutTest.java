package com.lantanagroup.pdex.common;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;

import org.hl7.fhir.r4.model.Consent;
import org.hl7.fhir.r4.model.Consent.ConsentProvisionType;
import org.hl7.fhir.r4.model.DateTimeType;
import org.hl7.fhir.r4.model.Organization;
import org.hl7.fhir.r4.model.Reference;
import org.junit.jupiter.api.Test;

import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.api.dao.IFhirResourceDao;
import ca.uhn.fhir.jpa.searchparam.SearchParameterMap;
import ca.uhn.fhir.parser.LenientErrorHandler;
import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.server.SimpleBundleProvider;

class ProviderAccessOptOutTest {

  private static final Date NOW = Date.from(Instant.parse("2026-12-17T12:00:00Z"));
  private static final String NPI_SYSTEM = "http://hl7.org/fhir/sid/us-npi";
  private static final String BASE = "http://a.example/fhir";

  private final Organization payer = payer();

  @Test
  void noConsentIsNotOptedOut() {
    assertFalse(optedOut());
  }

  @Test
  void currentDenyIsOptedOut() {
    assertTrue(optedOut(consent(ConsentProvisionType.DENY, "2026-12-01T00:00:00Z")));
  }

  @Test
  void denyForAnotherPayerDoesNotCount() {
    Consent deny = consent(ConsentProvisionType.DENY, "2026-12-01T00:00:00Z");
    deny.getOrganization().clear();
    deny.addOrganization(new Reference("Organization/payer-c"));
    assertFalse(optedOut(deny));
  }

  @Test
  void payerNamedByIdentifierCounts() {
    Consent deny = consent(ConsentProvisionType.DENY, "2026-12-01T00:00:00Z");
    deny.getOrganization().clear();
    deny.addOrganization().getIdentifier().setSystem(NPI_SYSTEM).setValue("1999900016");
    assertTrue(optedOut(deny));
  }

  @Test
  void inactiveDenyDoesNotCount() {
    Consent deny = consent(ConsentProvisionType.DENY, "2026-12-01T00:00:00Z");
    deny.setStatus(Consent.ConsentState.INACTIVE);
    assertFalse(optedOut(deny));
  }

  @Test
  void newerConsentWithNoTypeDoesNotCount() {
    Consent noType = consent(ConsentProvisionType.PERMIT, "2026-12-10T00:00:00Z");
    noType.getProvision().setType(null);
    assertTrue(optedOut(consent(ConsentProvisionType.DENY, "2026-12-01T00:00:00Z"), noType));
  }

  @Test
  void permitWithNoStartDoesNotCount() {
    assertTrue(optedOut(updated(consent(ConsentProvisionType.DENY, null), "2026-12-01T00:00:00Z"),
        updated(consent(ConsentProvisionType.PERMIT, null), "2026-12-02T00:00:00Z")));
  }

  @Test
  void denyWithNoStartCountsAsTheOldest() {
    assertTrue(optedOut(consent(ConsentProvisionType.DENY, null)));
    assertFalse(optedOut(consent(ConsentProvisionType.DENY, null),
        consent(ConsentProvisionType.PERMIT, "2026-01-01")));
  }

  @Test
  void denyWithUnreadableStartCountsAsTheOldest() {
    assertTrue(optedOut(parsed("deny", "\"start\": \"not-a-date\"")));
    assertFalse(optedOut(parsed("deny", "\"start\": \"not-a-date\""),
        consent(ConsentProvisionType.PERMIT, "2026-01-01")));
  }

  @Test
  void startWithNoOffsetReadsAsUtc() {
    assertTrue(optedOut(consent(ConsentProvisionType.PERMIT, "2026-12-01T00:00:00Z"),
        consent(ConsentProvisionType.DENY, "2026-12-10T00:00:00")));
    assertFalse(optedOut(consent(ConsentProvisionType.PERMIT, "2026-12-10T00:00:01Z"),
        consent(ConsentProvisionType.DENY, "2026-12-10T00:00:00")));
  }

  @Test
  void startWithOffsetIsComparedAsAnInstant() {
    assertFalse(optedOut(consent(ConsentProvisionType.DENY, "2026-12-01T00:30:00+05:00"),
        consent(ConsentProvisionType.PERMIT, "2026-11-30T20:00:00Z")));
    assertTrue(optedOut(consent(ConsentProvisionType.DENY, "2026-12-01T01:30:00+05:00"),
        consent(ConsentProvisionType.PERMIT, "2026-11-30T20:00:00Z")));
  }

  @Test
  void partialDateStartsAtItsFirstInstant() {
    assertTrue(optedOut(consent(ConsentProvisionType.DENY, "2026-12"),
        consent(ConsentProvisionType.PERMIT, "2026-11-01")));
  }

  @Test
  void consentThatHasNotStartedDoesNotCount() {
    assertTrue(optedOut(consent(ConsentProvisionType.DENY, "2026-11-01T00:00:00Z"),
        consent(ConsentProvisionType.PERMIT, "2026-12-17T12:00:01Z")));
    assertFalse(optedOut(consent(ConsentProvisionType.DENY, "2026-12-18")));
    assertTrue(optedOut(consent(ConsentProvisionType.DENY, "2026-12-17T12:00:00Z")));
  }

  @Test
  void consentThatHasEndedDoesNotCount() {
    assertFalse(optedOut(ended(consent(ConsentProvisionType.DENY, "2026-11-01T00:00:00Z"), "2026-12-17T11:59:59Z")));
    assertTrue(optedOut(ended(consent(ConsentProvisionType.DENY, "2026-11-01T00:00:00Z"), "2026-12-17T12:00:00Z")));
  }

  @Test
  void endWithNoOffsetReadsAsUtc() {
    assertFalse(optedOut(ended(consent(ConsentProvisionType.DENY, "2026-11-01T00:00:00Z"), "2026-12-17T11:59:59")));
    assertTrue(optedOut(ended(consent(ConsentProvisionType.DENY, "2026-11-01T00:00:00Z"), "2026-12-17T12:00:01")));
  }

  @Test
  void endWithLessPrecisionIncludesTheWholePeriod() {
    for (String end : List.of("2026-12-17", "2026-12", "2026")) {
      assertTrue(optedOut(ended(consent(ConsentProvisionType.DENY, "2026-11-01T00:00:00Z"), end)), end);
    }
    for (String end : List.of("2026-12-16", "2026-11", "2025")) {
      assertFalse(optedOut(ended(consent(ConsentProvisionType.DENY, "2025-01-01T00:00:00Z"), end)), end);
    }
  }

  @Test
  void unreadableEndCounts() {
    assertTrue(optedOut(parsed("deny", "\"start\": \"2026-11-01T00:00:00Z\", \"end\": \"not-a-date\"")));
  }

  @Test
  void endedPermitLetsTheOlderDenyWin() {
    assertTrue(optedOut(consent(ConsentProvisionType.DENY, "2026-11-01T00:00:00Z"),
        ended(consent(ConsentProvisionType.PERMIT, "2026-12-01T00:00:00Z"), "2026-12-10")));
  }

  @Test
  void newestStartWins() {
    assertFalse(optedOut(consent(ConsentProvisionType.DENY, "2026-11-01T00:00:00Z"),
        consent(ConsentProvisionType.PERMIT, "2026-12-01T00:00:00Z")));
    assertTrue(optedOut(consent(ConsentProvisionType.PERMIT, "2026-11-01T00:00:00Z"),
        consent(ConsentProvisionType.DENY, "2026-12-01T00:00:00Z")));
  }

  @Test
  void newestStartWinsOverANewerLastUpdated() {
    assertTrue(optedOut(updated(consent(ConsentProvisionType.DENY, "2026-12-01T00:00:00Z"), "2026-12-01T00:00:00Z"),
        updated(consent(ConsentProvisionType.PERMIT, "2026-11-01T00:00:00Z"), "2026-12-02T00:00:00Z")));
  }

  @Test
  void sameStartNewestLastUpdatedWins() {
    Consent deny = updated(consent(ConsentProvisionType.DENY, "2026-12-01T00:00:00Z"), "2026-12-02T00:00:00Z");
    Consent permit = updated(consent(ConsentProvisionType.PERMIT, "2026-12-01T00:00:00Z"), "2026-12-03T00:00:00Z");
    assertFalse(optedOut(deny, permit));
    updated(deny, "2026-12-04T00:00:00Z");
    assertTrue(optedOut(deny, permit));
  }

  @Test
  void sameStartAndLastUpdatedDenyWins() {
    Consent deny = updated(consent(ConsentProvisionType.DENY, "2026-12-01T00:00:00Z"), "2026-12-02T00:00:00Z");
    Consent permit = updated(consent(ConsentProvisionType.PERMIT, "2026-12-01T00:00:00Z"), "2026-12-02T00:00:00Z");
    assertTrue(optedOut(permit, deny));
    assertTrue(optedOut(deny, permit));
  }

  @Test
  void consentSearchThatReachesTheLimitFails() {
    DaoRegistry daoRegistry = mock(DaoRegistry.class);
    @SuppressWarnings("unchecked")
    IFhirResourceDao<Consent> consentDao = mock(IFhirResourceDao.class);
    doReturn(consentDao).when(daoRegistry).getResourceDao(Consent.class);
    List<Consent> tooMany = new ArrayList<>();
    for (int i = 0; i < 1000; i++) {
      tooMany.add(new Consent());
    }
    when(consentDao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
        .thenReturn(new SimpleBundleProvider(tooMany));

    ProviderAccessOptOut optOut = new ProviderAccessOptOut(daoRegistry, payer, BASE);
    IllegalStateException e = assertThrows(IllegalStateException.class, () -> optOut.isOptedOut("Patient/p1", NOW));
    assertTrue(e.getMessage().contains("limit of 1000"), e.getMessage());
  }

  @Test
  void searchedConsentsAreDecided() {
    DaoRegistry daoRegistry = mock(DaoRegistry.class);
    @SuppressWarnings("unchecked")
    IFhirResourceDao<Consent> consentDao = mock(IFhirResourceDao.class);
    doReturn(consentDao).when(daoRegistry).getResourceDao(Consent.class);
    when(consentDao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
        .thenReturn(new SimpleBundleProvider(List.of(consent(ConsentProvisionType.DENY, "2026-12-01T00:00:00Z"))));

    assertTrue(new ProviderAccessOptOut(daoRegistry, payer, BASE).isOptedOut("Patient/p1", NOW));
  }

  @Test
  void payerNamedByFullUrlOfThisServerCounts() {
    assertTrue(optedOutWithOrganization(BASE + "/Organization/payer-a", BASE));
    assertTrue(optedOutWithOrganization(BASE + "/Organization/payer-a/_history/3", BASE));
  }

  @Test
  void payerIdOnAnotherServerDoesNotCount() {
    assertFalse(optedOutWithOrganization("http://b.example/fhir/Organization/payer-a", BASE));
    assertFalse(optedOutWithOrganization("http://a.example/fhir2/Organization/payer-a", BASE));
  }

  @Test
  void fullUrlDoesNotCountWithNoServerBase() {
    assertTrue(optedOutWithOrganization("Organization/payer-a", null));
    assertFalse(optedOutWithOrganization(BASE + "/Organization/payer-a", null));
  }

  private boolean optedOutWithOrganization(String reference, String serverBase) {
    Consent deny = consent(ConsentProvisionType.DENY, "2026-12-01T00:00:00Z");
    deny.getOrganization().clear();
    deny.addOrganization(new Reference(reference));
    return ProviderAccessOptOut.isOptedOut(List.of(deny), payer, serverBase, NOW);
  }

  private boolean optedOut(Consent... consents) {
    return ProviderAccessOptOut.isOptedOut(List.of(consents), payer, BASE, NOW);
  }

  private static Consent consent(ConsentProvisionType type, String start) {
    Consent consent = new Consent();
    consent.setStatus(Consent.ConsentState.ACTIVE);
    consent.addCategory().addCoding()
        .setSystem("http://hl7.org/fhir/us/davinci-pdex/CodeSystem/pdex-consent-api-purpose").setCode("provider-access");
    consent.setPatient(new Reference("Patient/p1"));
    consent.addOrganization(new Reference("Organization/payer-a"));
    consent.getProvision().setType(type);
    if (start != null) {
      DateTimeType element = new DateTimeType();
      element.setValueAsString(start);
      consent.getProvision().getPeriod().setStartElement(element);
    }
    return consent;
  }

  /** HAPI cannot set an unreadable date, but a lenient parser keeps it as text. */
  private static Consent parsed(String type, String period) {
    String json = "{\"resourceType\": \"Consent\", \"status\": \"active\","
        + " \"category\": [{\"coding\": [{\"system\": \"http://hl7.org/fhir/us/davinci-pdex/CodeSystem/pdex-consent-api-purpose\","
        + " \"code\": \"provider-access\"}]}],"
        + " \"organization\": [{\"reference\": \"Organization/payer-a\"}],"
        + " \"provision\": {\"type\": \"" + type + "\", \"period\": {" + period + "}}}";
    return FhirContext.forR4Cached().newJsonParser()
        .setParserErrorHandler(new LenientErrorHandler().setErrorOnInvalidValue(false))
        .parseResource(Consent.class, json);
  }

  private static Consent ended(Consent consent, String end) {
    DateTimeType element = new DateTimeType();
    element.setValueAsString(end);
    consent.getProvision().getPeriod().setEndElement(element);
    return consent;
  }

  private static Consent updated(Consent consent, String lastUpdated) {
    consent.getMeta().setLastUpdated(Date.from(Instant.parse(lastUpdated)));
    return consent;
  }

  private static Organization payer() {
    Organization payer = new Organization();
    payer.setId("Organization/payer-a");
    payer.addIdentifier().setSystem(NPI_SYSTEM).setValue("1999900016");
    return payer;
  }
}
