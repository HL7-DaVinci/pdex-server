package com.lantanagroup.pdex.common;

import java.util.List;
import java.util.regex.Pattern;

import org.hl7.fhir.r4.model.IdType;
import org.hl7.fhir.r4.model.Identifier;
import org.hl7.fhir.r4.model.Organization;
import org.hl7.fhir.r4.model.Reference;

import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.searchparam.SearchParameterMap;
import ca.uhn.fhir.rest.api.server.SystemRequestDetails;
import ca.uhn.fhir.rest.param.TokenParam;
import ca.uhn.fhir.rest.server.exceptions.ResourceGoneException;
import ca.uhn.fhir.rest.server.exceptions.ResourceNotFoundException;

/** Finds the payer Organization of this server that a payor reference names. */
public class PayerResolver {

  private static final String ORGANIZATION_TYPE_SYSTEM = "http://terminology.hl7.org/CodeSystem/organization-type";
  private static final int SEARCH_LIMIT = 10;
  private static final Pattern ORGANIZATION_REFERENCE = Pattern.compile("^Organization/[^/:#?]+(/_history/[^/]+)?$");

  private final DaoRegistry daoRegistry;

  public PayerResolver(DaoRegistry daoRegistry) {
    this.daoRegistry = daoRegistry;
  }

  /** The payer Organization that the reference names, or null. */
  public Organization resolve(Reference payor) {
    if (payor == null || payor.isEmpty()) {
      return null;
    }
    if (payor.hasReference()) {
      return payerOrNull(readOrNull(payor.getReference()));
    }
    if (!payor.hasIdentifier()) {
      return null;
    }
    Identifier identifier = payor.getIdentifier();
    if (!identifier.hasSystem() || !identifier.hasValue()) {
      return null;
    }
    SearchParameterMap map = new SearchParameterMap()
        .add("identifier", new TokenParam(identifier.getSystem(), identifier.getValue()));
    map.setLoadSynchronous(true);
    map.setLoadSynchronousUpTo(SEARCH_LIMIT);
    List<Organization> found = daoRegistry.getResourceDao(Organization.class).search(map, new SystemRequestDetails())
        .getAllResources().stream().map(Organization.class::cast).toList();
    // A search that reaches the limit could have dropped a result.
    if (found.size() >= SEARCH_LIMIT) {
      return null;
    }
    List<Organization> payers = found.stream().filter(PayerResolver::isPayerType).toList();
    return payers.size() == 1 ? payers.get(0) : null;
  }

  private Organization readOrNull(String reference) {
    if (!ORGANIZATION_REFERENCE.matcher(reference).matches()) {
      return null;
    }
    try {
      return daoRegistry.getResourceDao(Organization.class)
          .read(new IdType(reference).toUnqualifiedVersionless(), new SystemRequestDetails());
    } catch (ResourceNotFoundException | ResourceGoneException e) {
      return null;
    }
  }

  private static Organization payerOrNull(Organization organization) {
    return organization != null && isPayerType(organization) ? organization : null;
  }

  private static boolean isPayerType(Organization organization) {
    return organization.getType().stream().anyMatch(t -> t.getCoding().stream()
        .anyMatch(c -> ORGANIZATION_TYPE_SYSTEM.equals(c.getSystem()) && "pay".equals(c.getCode())));
  }

}
