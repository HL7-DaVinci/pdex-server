package com.lantanagroup.pdex.common;

import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.Year;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.Comparator;
import java.util.Date;
import java.util.List;

import org.hl7.fhir.r4.model.Consent;
import org.hl7.fhir.r4.model.Consent.ConsentProvisionType;
import org.hl7.fhir.r4.model.Consent.ConsentState;
import org.hl7.fhir.r4.model.Organization;
import org.hl7.fhir.r4.model.Period;

import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.searchparam.SearchParameterMap;
import ca.uhn.fhir.rest.api.server.SystemRequestDetails;
import ca.uhn.fhir.rest.param.ReferenceParam;

/** Decides if a member has opted out of Provider Access for one payer. */
public class ProviderAccessOptOut {

  private static final String PURPOSE_SYSTEM = "http://hl7.org/fhir/us/davinci-pdex/CodeSystem/pdex-consent-api-purpose";
  private static final int SEARCH_LIMIT = 1000;

  private static final Comparator<Consent> NEWEST_FIRST = Comparator
      .comparingLong(ProviderAccessOptOut::start)
      .thenComparingLong((Consent c) -> c.getMeta().hasLastUpdated() ? c.getMeta().getLastUpdated().getTime() : Long.MIN_VALUE)
      .reversed()
      .thenComparingInt(c -> c.getProvision().getType() == ConsentProvisionType.DENY ? 0 : 1);

  private final DaoRegistry daoRegistry;
  private final Organization payer;
  private final String serverBase;

  public ProviderAccessOptOut(DaoRegistry daoRegistry, Organization payer, String serverBase) {
    this.daoRegistry = daoRegistry;
    this.payer = payer;
    this.serverBase = serverBase;
  }

  /** patientId is the relative reference of the stored Patient. */
  public boolean isOptedOut(String patientId, Date now) {
    SearchParameterMap map = new SearchParameterMap().add("patient", new ReferenceParam(patientId));
    map.setLoadSynchronous(true);
    map.setLoadSynchronousUpTo(SEARCH_LIMIT);
    List<Consent> consents = daoRegistry.getResourceDao(Consent.class).search(map, new SystemRequestDetails())
        .getAllResources().stream().map(Consent.class::cast).toList();
    // A search that reaches the limit could have dropped a deny.
    if (consents.size() >= SEARCH_LIMIT) {
      throw new IllegalStateException("The Consent search reached the limit of " + SEARCH_LIMIT);
    }
    return isOptedOut(consents, payer, serverBase, now);
  }

  /** Of the active provider-access Consents for the payer that are in force at now, the newest decides. */
  public static boolean isOptedOut(List<Consent> consents, Organization payer, String serverBase, Date now) {
    return consents.stream()
        .filter(ProviderAccessOptOut::isProviderAccessConsent)
        .filter(c -> c.getOrganization().stream().anyMatch(o -> PayerResolver.namesPayer(o, payer, serverBase)))
        .filter(c -> isInForce(c, now.getTime()))
        .min(NEWEST_FIRST)
        .map(c -> c.getProvision().getType() == ConsentProvisionType.DENY)
        .orElse(false);
  }

  private static boolean isProviderAccessConsent(Consent consent) {
    return consent.getStatus() == ConsentState.ACTIVE && consent.getCategory().stream()
        .anyMatch(c -> c.getCoding().stream()
            .anyMatch(k -> PURPOSE_SYSTEM.equals(k.getSystem()) && "provider-access".equals(k.getCode())));
  }

  private static boolean isInForce(Consent consent, long now) {
    ConsentProvisionType type = consent.getProvision().getType();
    if (type != ConsentProvisionType.PERMIT && type != ConsentProvisionType.DENY) {
      return false;
    }
    long start = start(consent);
    // A deny with no readable start still counts, as the oldest. A permit needs a start.
    if (start == Long.MIN_VALUE && type == ConsentProvisionType.PERMIT) {
      return false;
    }
    Long end = instant(consent.getProvision().getPeriod().getEndElement().getValueAsString(), true);
    return start <= now && (end == null || end >= now);
  }

  private static long start(Consent consent) {
    Period period = consent.getProvision().getPeriod();
    Long start = instant(period.getStartElement().getValueAsString(), false);
    return start == null ? Long.MIN_VALUE : start;
  }

  /**
   * Epoch milliseconds of the first instant of the value, or of its last instant when last is true. A date, month or
   * year is a UTC period, and a time with no offset is UTC. Null when the value is absent or cannot be read.
   */
  private static Long instant(String value, boolean last) {
    if (value == null) {
      return null;
    }
    try {
      if (value.matches("\\d{4}")) {
        Year year = Year.parse(value);
        return bound(year.atDay(1), year.plusYears(1).atDay(1), last);
      }
      if (value.matches("\\d{4}-\\d{2}")) {
        YearMonth month = YearMonth.parse(value);
        return bound(month.atDay(1), month.plusMonths(1).atDay(1), last);
      }
      if (value.matches("\\d{4}-\\d{2}-\\d{2}")) {
        LocalDate day = LocalDate.parse(value);
        return bound(day, day.plusDays(1), last);
      }
      try {
        return OffsetDateTime.parse(value).toInstant().toEpochMilli();
      } catch (DateTimeException e) {
        return LocalDateTime.parse(value).toInstant(ZoneOffset.UTC).toEpochMilli();
      }
    } catch (DateTimeException e) {
      return null;
    }
  }

  private static long bound(LocalDate first, LocalDate next, boolean last) {
    return last ? utcMillis(next) - 1 : utcMillis(first);
  }

  private static long utcMillis(LocalDate day) {
    return day.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
  }

}
