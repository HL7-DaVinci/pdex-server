package com.lantanagroup.pdex.export;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.util.List;

import org.hl7.fhir.r4.model.Base;
import org.hl7.fhir.r4.model.CanonicalType;
import org.hl7.fhir.r4.model.CodeableConcept;
import org.hl7.fhir.r4.model.Coding;
import org.hl7.fhir.r4.model.ExplanationOfBenefit;
import org.hl7.fhir.r4.model.ExplanationOfBenefit.AddedItemComponent;
import org.hl7.fhir.r4.model.ExplanationOfBenefit.AddedItemDetailComponent;
import org.hl7.fhir.r4.model.ExplanationOfBenefit.AdjudicationComponent;
import org.hl7.fhir.r4.model.ExplanationOfBenefit.DetailComponent;
import org.hl7.fhir.r4.model.ExplanationOfBenefit.ItemComponent;
import org.hl7.fhir.r4.model.ExplanationOfBenefit.Use;
import org.hl7.fhir.r4.model.Extension;
import org.hl7.fhir.r4.model.Identifier;
import org.hl7.fhir.r4.model.Money;
import org.hl7.fhir.r4.model.Narrative.NarrativeStatus;
import org.hl7.fhir.r4.model.Patient;
import org.hl7.fhir.r4.model.StringType;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.util.FhirTerser;

class NonFinancialClaimTest {

  private static final FhirContext CTX = FhirContext.forR4Cached();
  private static final FhirTerser TERSER = CTX.newTerser();
  private static final String CARIN_SD = "http://hl7.org/fhir/us/carin-bb/StructureDefinition/";
  private static final String DISCRIMINATOR = "http://hl7.org/fhir/us/carin-bb/CodeSystem/C4BBAdjudicationDiscriminator";

  private static ExplanationOfBenefit load(String path) throws IOException {
    try (InputStream in = NonFinancialClaimTest.class.getResourceAsStream(path)) {
      return CTX.newJsonParser().parseResource(ExplanationOfBenefit.class, in);
    }
  }

  private static ExplanationOfBenefit nonFinancial(ExplanationOfBenefit eob) {
    return NonFinancialClaim.of(eob).orElseThrow();
  }

  private static List<String> adjudications(ExplanationOfBenefit eob) {
    return TERSER.getAllPopulatedChildElementsOfType(eob, AdjudicationComponent.class).stream()
        .map(a -> a.getCategory().getCodingFirstRep().getCode() + "|" + a.getReason().getCodingFirstRep().getCode())
        .toList();
  }

  private static ExplanationOfBenefit claim() {
    ExplanationOfBenefit eob = new ExplanationOfBenefit().setUse(Use.CLAIM);
    eob.getMeta().addProfile(CARIN_SD + "C4BB-ExplanationOfBenefit-Professional-NonClinician|2.2.0");
    return eob;
  }

  private static Money usd(int value) {
    return new Money().setValue(value).setCurrency("USD");
  }

  private static AdjudicationComponent adjudication(String system, String code) {
    return new AdjudicationComponent().setCategory(new CodeableConcept(new Coding(system, code, null)));
  }

  private static List<AdjudicationComponent> moneyAdjudications() {
    return List.of(
        adjudication("http://terminology.hl7.org/CodeSystem/adjudication", "submitted").setAmount(usd(10)),
        adjudication(DISCRIMINATOR, "benefitpaymentstatus").setValue(BigDecimal.ONE).setAmount(usd(11))
            .setReason(new CodeableConcept(new Coding(null, "payable", null))),
        adjudication(DISCRIMINATOR, "allowedunits").setValue(new BigDecimal(3)).setAmount(usd(12)));
  }

  @ParameterizedTest
  @ValueSource(strings = {"Inpatient1", "Inpatient2", "Oral1", "Oral2", "Outpatient1", "Outpatient2", "Pharmacy1",
      "Professional1", "Professional2", "ProfessionalTransportation1"})
  void fullCarinExampleMatchesItsPublishedNonFinancialPair(String name) throws IOException {
    ExplanationOfBenefit full = load("/carin-bb/ExplanationOfBenefit-EOB" + name + ".json");
    ExplanationOfBenefit published = load("/carin-bb/ExplanationOfBenefit-BB-EOB" + name + "-nonfinancial.json");

    ExplanationOfBenefit result = nonFinancial(full);

    assertTrue(TERSER.getAllPopulatedChildElementsOfType(result, Money.class).isEmpty());
    assertEquals(adjudications(published), adjudications(result));
    assertEquals(published.getMeta().getProfile().get(0).getValue(), result.getMeta().getProfile().get(0).getValue());
    assertTrue(result.getPayee().getType().equalsDeep(full.getPayee().getType()));
    assertTrue(adjudications(result).stream().anyMatch(a -> a.startsWith("benefitpaymentstatus|") && !a.endsWith("|null")),
        "benefitpaymentstatus with its reason is required by each Basis profile");
  }

  @Test
  void publishedNonFinancialExampleLosesItsTotal() throws IOException {
    ExplanationOfBenefit published = load("/carin-bb/ExplanationOfBenefit-BB-EOBProfessionalTransportation1-nonfinancial.json");
    assertTrue(published.hasTotal());

    ExplanationOfBenefit result = nonFinancial(published);

    assertFalse(result.hasTotal());
    assertTrue(TERSER.getAllPopulatedChildElementsOfType(result, Money.class).isEmpty());
  }

  @Test
  void removesMoneyAtEachLevel() {
    ExplanationOfBenefit eob = claim();
    eob.getAdjudication().addAll(moneyAdjudications());
    eob.addTotal().setAmount(usd(1)).setCategory(new CodeableConcept().setText("submitted"));
    eob.addBenefitBalance().addFinancial().setUsed(usd(2));
    eob.getPayment().setAmount(usd(3)).setIdentifier(new Identifier().setValue("check-1"))
        .setType(new CodeableConcept().setText("complete"));
    eob.getText().setStatus(NarrativeStatus.GENERATED).setDivAsString("<div>$100</div>");
    Extension outer = eob.addExtension().setUrl("urn:outer");
    outer.addExtension("urn:inner-money", usd(4));
    outer.addExtension("urn:inner-text", new StringType("kept"));
    eob.addExtension("urn:money", usd(5));

    ItemComponent item = eob.addItem().setSequence(1).setUnitPrice(usd(6)).setNet(usd(7)).setFactor(2);
    item.getAdjudication().addAll(moneyAdjudications());
    item.addExtension("urn:item-money", usd(8));
    DetailComponent detail = item.addDetail().setUnitPrice(usd(9)).setNet(usd(10)).setFactor(2);
    detail.getAdjudication().addAll(moneyAdjudications());
    detail.addSubDetail().setUnitPrice(usd(11)).setNet(usd(12)).setFactor(2).getAdjudication().addAll(moneyAdjudications());
    AddedItemComponent addItem = eob.addAddItem().setUnitPrice(usd(13)).setNet(usd(14)).setFactor(2);
    addItem.getAdjudication().addAll(moneyAdjudications());
    AddedItemDetailComponent addDetail = addItem.addDetail().setUnitPrice(usd(15)).setNet(usd(16)).setFactor(2);
    addDetail.getAdjudication().addAll(moneyAdjudications());
    addDetail.addSubDetail().setUnitPrice(usd(17)).setNet(usd(18)).setFactor(2).getAdjudication().addAll(moneyAdjudications());

    ExplanationOfBenefit result = nonFinancial(eob);

    assertTrue(TERSER.getAllPopulatedChildElementsOfType(result, Money.class).isEmpty());
    assertFalse(result.hasTotal());
    assertFalse(result.hasBenefitBalance());
    assertFalse(result.hasText());
    assertFalse(result.getPayment().hasIdentifier());
    assertEquals("complete", result.getPayment().getType().getText());
    assertEquals(CARIN_SD + "C4BB-ExplanationOfBenefit-Professional-NonClinician-Basis|2.2.0",
        result.getMeta().getProfile().get(0).getValue());
    assertTrue(CTX.newFhirPath().evaluate(result, "descendants().factor", Base.class).isEmpty());

    List<AdjudicationComponent> kept = TERSER.getAllPopulatedChildElementsOfType(result, AdjudicationComponent.class);
    assertEquals(14, kept.size(), "two discriminator entries at each of the seven places");
    for (AdjudicationComponent a : kept) {
      String code = a.getCategory().getCodingFirstRep().getCode();
      assertEquals("allowedunits".equals(code), a.hasValue(), code);
      if (a.hasValue()) {
        assertEquals(0, new BigDecimal(3).compareTo(a.getValue()));
      } else {
        assertEquals("payable", a.getReason().getCodingFirstRep().getCode());
      }
    }

    Extension keptOuter = result.getExtensionByUrl("urn:outer");
    assertFalse(keptOuter.hasExtension("urn:inner-money"));
    assertTrue(keptOuter.hasExtension("urn:inner-text"));
  }

  @Test
  void priorAuthorizationIsReturnedUnchanged() throws IOException {
    ExplanationOfBenefit priorAuth = load("/test-data/ExplanationOfBenefit-priorauth-approved.json");
    ExplanationOfBenefit before = priorAuth.copy();

    ExplanationOfBenefit result = nonFinancial(priorAuth);

    assertTrue(result.equalsDeep(before));
    assertTrue(priorAuth.equalsDeep(before));
  }

  @Test
  void argumentIsNotChanged() throws IOException {
    ExplanationOfBenefit full = load("/carin-bb/ExplanationOfBenefit-EOBProfessional2.json");
    ExplanationOfBenefit before = full.copy();

    nonFinancial(full);

    assertTrue(full.equalsDeep(before));
  }

  @Test
  void keepsOtherProfiles() {
    ExplanationOfBenefit eob = claim();
    eob.getMeta().addProfile("http://example.org/other");

    ExplanationOfBenefit result = nonFinancial(eob);

    assertEquals("http://example.org/other", result.getMeta().getProfile().get(1).getValue());
  }

  @Test
  void acceptsBasisProfileWithoutVersion() {
    ExplanationOfBenefit eob = new ExplanationOfBenefit().setUse(Use.CLAIM);
    eob.getMeta().addProfile(CARIN_SD + "C4BB-ExplanationOfBenefit-Oral-Basis");

    assertEquals(CARIN_SD + "C4BB-ExplanationOfBenefit-Oral-Basis", nonFinancial(eob).getMeta().getProfile().get(0).getValue());
  }

  @Test
  void leavesOutPredetermination() {
    assertTrue(NonFinancialClaim.of(claim().setUse(Use.PREDETERMINATION)).isEmpty());
  }

  @Test
  void leavesOutClaimWithoutUse() {
    ExplanationOfBenefit eob = claim();
    eob.setUseElement(null);
    assertTrue(NonFinancialClaim.of(eob).isEmpty());
  }

  @Test
  void leavesOutClaimWithContained() {
    ExplanationOfBenefit eob = claim();
    eob.addContained(new Patient().setId("p"));
    assertTrue(NonFinancialClaim.of(eob).isEmpty());
  }

  @Test
  void leavesOutClaimWithoutCarinProfile() {
    ExplanationOfBenefit noProfile = new ExplanationOfBenefit().setUse(Use.CLAIM);
    ExplanationOfBenefit otherProfile = new ExplanationOfBenefit().setUse(Use.CLAIM);
    otherProfile.getMeta().addProfile(CARIN_SD + "C4BB-ExplanationOfBenefit");
    assertTrue(NonFinancialClaim.of(noProfile).isEmpty());
    assertTrue(NonFinancialClaim.of(otherProfile).isEmpty());
  }

  @Test
  void leavesOutClaimWithMoneyInModifierExtension() {
    ExplanationOfBenefit eob = claim();
    eob.addItem().setSequence(1).addModifierExtension().setUrl("urn:modifier-money").setValue(usd(1));
    assertTrue(NonFinancialClaim.of(eob).isEmpty());
  }

  @Test
  void profileEntryWithoutValueDoesNotMatch() {
    CanonicalType extensionOnly = new CanonicalType();
    extensionOnly.addExtension("urn:note", new StringType("no value"));

    ExplanationOfBenefit withCarin = claim();
    withCarin.getMeta().getProfile().add(extensionOnly.copy());
    ExplanationOfBenefit alone = new ExplanationOfBenefit().setUse(Use.CLAIM);
    alone.getMeta().getProfile().add(extensionOnly.copy());

    assertTrue(NonFinancialClaim.of(withCarin).isPresent());
    assertTrue(NonFinancialClaim.of(alone).isEmpty());
  }

}
