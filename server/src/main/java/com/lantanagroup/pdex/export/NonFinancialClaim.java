package com.lantanagroup.pdex.export;

import java.util.List;
import java.util.Optional;
import java.util.Set;

import org.hl7.fhir.r4.model.Base;
import org.hl7.fhir.r4.model.CanonicalType;
import org.hl7.fhir.r4.model.DomainResource;
import org.hl7.fhir.r4.model.Element;
import org.hl7.fhir.r4.model.ExplanationOfBenefit;
import org.hl7.fhir.r4.model.ExplanationOfBenefit.AddedItemComponent;
import org.hl7.fhir.r4.model.ExplanationOfBenefit.AddedItemDetailComponent;
import org.hl7.fhir.r4.model.ExplanationOfBenefit.AddedItemDetailSubDetailComponent;
import org.hl7.fhir.r4.model.ExplanationOfBenefit.AdjudicationComponent;
import org.hl7.fhir.r4.model.ExplanationOfBenefit.DetailComponent;
import org.hl7.fhir.r4.model.ExplanationOfBenefit.ItemComponent;
import org.hl7.fhir.r4.model.ExplanationOfBenefit.PaymentComponent;
import org.hl7.fhir.r4.model.ExplanationOfBenefit.SubDetailComponent;
import org.hl7.fhir.r4.model.ExplanationOfBenefit.Use;
import org.hl7.fhir.r4.model.Extension;
import org.hl7.fhir.r4.model.Money;
import org.hl7.fhir.r4.model.Property;

import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.util.FhirTerser;

/**
 * The non-financial view of a claim that pdex-75 asks for: the CARIN Basis form, without provider remittances and
 * cost sharing.
 */
public final class NonFinancialClaim {

  private static final String CARIN_SD = "http://hl7.org/fhir/us/carin-bb/StructureDefinition/C4BB-ExplanationOfBenefit-";
  private static final Set<String> FULL_PROFILES = Set.of(
      CARIN_SD + "Inpatient-Institutional",
      CARIN_SD + "Outpatient-Institutional",
      CARIN_SD + "Pharmacy",
      CARIN_SD + "Professional-NonClinician",
      CARIN_SD + "Oral");
  private static final String BASIS = "-Basis";
  private static final FhirTerser TERSER = FhirContext.forR4Cached().newTerser();
  private static final String DISCRIMINATOR = "http://hl7.org/fhir/us/carin-bb/CodeSystem/C4BBAdjudicationDiscriminator";

  private NonFinancialClaim() {
  }

  /** Empty when the server cannot give the resource in the form that pdex-75 asks for. */
  public static Optional<ExplanationOfBenefit> of(ExplanationOfBenefit eob) {
    if (eob.getUse() == Use.PREAUTHORIZATION) {
      return Optional.of(eob);
    }
    if (eob.getUse() != Use.CLAIM || eob.hasContained() || !hasCarinProfile(eob)) {
      return Optional.empty();
    }
    ExplanationOfBenefit copy = eob.copy();
    copy.setText(null);
    copy.setTotal(null);
    copy.setBenefitBalance(null);
    copy.setPayment(nonFinancial(copy.getPayment()));
    keepNonFinancial(copy.getAdjudication());
    for (ItemComponent item : copy.getItem()) {
      keepNonFinancial(item.getAdjudication());
      item.setUnitPrice(null).setNet(null).setFactorElement(null);
      for (DetailComponent detail : item.getDetail()) {
        keepNonFinancial(detail.getAdjudication());
        detail.setUnitPrice(null).setNet(null).setFactorElement(null);
        for (SubDetailComponent subDetail : detail.getSubDetail()) {
          keepNonFinancial(subDetail.getAdjudication());
          subDetail.setUnitPrice(null).setNet(null).setFactorElement(null);
        }
      }
    }
    for (AddedItemComponent addItem : copy.getAddItem()) {
      keepNonFinancial(addItem.getAdjudication());
      addItem.setUnitPrice(null).setNet(null).setFactorElement(null);
      for (AddedItemDetailComponent detail : addItem.getDetail()) {
        keepNonFinancial(detail.getAdjudication());
        detail.setUnitPrice(null).setNet(null).setFactorElement(null);
        for (AddedItemDetailSubDetailComponent subDetail : detail.getSubDetail()) {
          keepNonFinancial(subDetail.getAdjudication());
          subDetail.setUnitPrice(null).setNet(null).setFactorElement(null);
        }
      }
    }
    removeMoneyExtensions(copy);
    // A Money value that is still present, for example in a modifierExtension, cannot be removed without a change of meaning.
    if (!TERSER.getAllPopulatedChildElementsOfType(copy, Money.class).isEmpty()) {
      return Optional.empty();
    }
    for (CanonicalType profile : copy.getMeta().getProfile()) {
      if (!profile.hasValue()) {
        continue;
      }
      String[] urlAndVersion = profile.getValue().split("\\|", 2);
      if (FULL_PROFILES.contains(urlAndVersion[0])) {
        profile.setValue(urlAndVersion[0] + BASIS + (urlAndVersion.length > 1 ? "|" + urlAndVersion[1] : ""));
      }
    }
    return Optional.of(copy);
  }

  private static boolean hasCarinProfile(ExplanationOfBenefit eob) {
    return eob.getMeta().getProfile().stream()
        .filter(CanonicalType::hasValue)
        .map(profile -> profile.getValue().split("\\|", 2)[0])
        .anyMatch(url -> FULL_PROFILES.contains(url) || FULL_PROFILES.contains(url.replaceFirst(BASIS + "$", "")));
  }

  private static PaymentComponent nonFinancial(PaymentComponent payment) {
    if (!payment.hasType() && !payment.hasDate()) {
      return null;
    }
    return new PaymentComponent().setType(payment.getType()).setDateElement(payment.getDateElement());
  }

  private static void keepNonFinancial(List<AdjudicationComponent> adjudications) {
    adjudications.removeIf(a -> a.getCategory().getCoding().stream().noneMatch(c -> DISCRIMINATOR.equals(c.getSystem())));
    for (AdjudicationComponent adjudication : adjudications) {
      adjudication.setAmount(null);
      if (!adjudication.getCategory().hasCoding(DISCRIMINATOR, "allowedunits")) {
        adjudication.setValueElement(null);
      }
    }
  }

  private static void removeMoneyExtensions(Base base) {
    if (base instanceof Element element) {
      element.getExtension().removeIf(NonFinancialClaim::hasMoney);
    } else if (base instanceof DomainResource resource) {
      resource.getExtension().removeIf(NonFinancialClaim::hasMoney);
    }
    for (Property property : base.children()) {
      for (Base value : property.getValues()) {
        removeMoneyExtensions(value);
      }
    }
  }

  private static boolean hasMoney(Extension extension) {
    return extension.getValue() instanceof Money;
  }

}
