package com.lantanagroup.pdex.common;

import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;

import org.hl7.fhir.instance.model.api.IIdType;
import org.hl7.fhir.r4.model.Organization;
import org.hl7.fhir.r4.model.Reference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.api.dao.IFhirResourceDao;
import ca.uhn.fhir.jpa.searchparam.SearchParameterMap;
import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.server.SimpleBundleProvider;

class PayerResolverTest {

  private static final String BASE = "http://a.example/fhir";

  private final DaoRegistry daoRegistry = mock(DaoRegistry.class);
  @SuppressWarnings("unchecked")
  private final IFhirResourceDao<Organization> organizationDao = mock(IFhirResourceDao.class);
  private final Organization payer = new Organization();

  @BeforeEach
  void setUp() {
    payer.setId("Organization/payer-a");
    payer.addType().addCoding().setSystem("http://terminology.hl7.org/CodeSystem/organization-type").setCode("pay");
    doReturn(organizationDao).when(daoRegistry).getResourceDao(Organization.class);
    when(organizationDao.read(any(IIdType.class), any(RequestDetails.class))).thenReturn(payer);
  }

  @Test
  void relativeReferenceNamesThePayer() {
    assertSame(payer, resolve("Organization/payer-a", BASE));
    assertSame(payer, resolve("Organization/payer-a", null));
  }

  @Test
  void fullUrlOfThisServerNamesThePayer() {
    assertSame(payer, resolve(BASE + "/Organization/payer-a", BASE));
    assertSame(payer, resolve(BASE + "/Organization/payer-a/_history/2", BASE));
    verify(organizationDao, times(2))
        .read(argThat(id -> "Organization/payer-a".equals(id.getValue())), any(RequestDetails.class));
  }

  @Test
  void fullUrlOfAnotherServerNamesNoPayerAndReadsNothing() {
    assertNull(resolve("http://b.example/fhir/Organization/payer-a", BASE));
    assertNull(resolve("http://a.example/fhir2/Organization/payer-a", BASE));
    assertNull(resolve(BASE + "/Organization/payer-a", null));
    verify(organizationDao, never()).read(any(IIdType.class), any(RequestDetails.class));
  }

  @Test
  void sharedNpiNamesThePayerAndNotTheProvider() {
    Organization provider = new Organization();
    provider.setId("Organization/provider-a");
    when(organizationDao.search(any(SearchParameterMap.class), any(RequestDetails.class)))
        .thenReturn(new SimpleBundleProvider(List.of(provider, payer)));
    Reference payor = new Reference();
    payor.getIdentifier().setSystem("http://hl7.org/fhir/sid/us-npi").setValue("1999900016");

    assertSame(payer, new PayerResolver(daoRegistry).resolve(payor, BASE));
  }

  private Organization resolve(String reference, String serverBase) {
    return new PayerResolver(daoRegistry).resolve(new Reference(reference), serverBase);
  }

}
