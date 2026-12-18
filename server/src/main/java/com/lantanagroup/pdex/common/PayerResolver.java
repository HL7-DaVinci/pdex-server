package com.lantanagroup.pdex.common;

import java.util.List;
import java.util.Objects;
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
  private static final Pattern RELATIVE_REFERENCE = Pattern.compile("^[A-Za-z]+/[^/:#?]+(/_history/[^/]+)?$");

  private final DaoRegistry daoRegistry;

  public PayerResolver(DaoRegistry daoRegistry) {
    this.daoRegistry = daoRegistry;
  }

  /**
   * The payer Organization that the reference names, or null. A full URL names it only when it starts with serverBase,
   * the base of this server.
   */
  public Organization resolve(Reference payor, String serverBase) {
    if (payor == null || payor.isEmpty()) {
      return null;
    }
    if (payor.hasReference()) {
      return payerOrNull(readOrNull(ServerReference.local(payor.getReference(), serverBase)));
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

  /**
   * True when the reference names the payer: by its relative reference, by a full URL that starts with serverBase, the
   * base of this server, or by one of its identifiers.
   */
  public static boolean namesPayer(Reference reference, Organization payer, String serverBase) {
    String payerOrganization = "Organization/" + payer.getIdElement().getIdPart();
    String text = ServerReference.local(reference.getReference(), serverBase);
    if (text != null && !text.isEmpty()) {
      if (text.equals(payerOrganization)) {
        return true;
      }
      if (RELATIVE_REFERENCE.matcher(text).matches()
          && Objects.equals(referenceParts(text), referenceParts(payerOrganization))) {
        return true;
      }
    }
    Identifier identifier = reference.getIdentifier();
    return identifier != null && identifier.hasValue() && payer.getIdentifier().stream()
        .anyMatch(e -> Objects.equals(e.getSystem(), identifier.getSystem())
            && Objects.equals(e.getValue(), identifier.getValue()));
  }

  /** Type and id of a reference, or null. The history part is cut off. */
  private static List<String> referenceParts(String reference) {
    String[] segments = reference.split("/_history/")[0].split("/");
    if (segments.length < 2 || segments[segments.length - 1].isEmpty() || segments[segments.length - 2].isEmpty()) {
      return null;
    }
    return List.of(segments[segments.length - 2], segments[segments.length - 1]);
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
