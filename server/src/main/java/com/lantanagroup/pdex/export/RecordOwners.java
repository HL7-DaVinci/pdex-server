package com.lantanagroup.pdex.export;

import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import org.hl7.fhir.instance.model.api.IBaseResource;
import org.hl7.fhir.instance.model.api.IIdType;
import org.hl7.fhir.r4.model.IdType;
import org.hl7.fhir.r4.model.Reference;

import com.lantanagroup.pdex.common.ServerReference;

import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.server.exceptions.ResourceGoneException;
import ca.uhn.fhir.rest.server.exceptions.ResourceNotFoundException;

/** The Patients whose compartment holds a record. */
class RecordOwners {

  private static final Pattern RELATIVE_REFERENCE = Pattern.compile("^([A-Z][A-Za-z]+)/([A-Za-z0-9\\-.]{1,64})(/_history/[^/]+)?$");

  private final FhirContext fhirContext;
  private final DaoRegistry daoRegistry;
  private final RequestDetails requestDetails;
  private final String serverBase;

  RecordOwners(FhirContext fhirContext, DaoRegistry daoRegistry, RequestDetails requestDetails, String serverBase) {
    this.fhirContext = fhirContext;
    this.daoRegistry = daoRegistry;
    this.requestDetails = requestDetails;
    this.serverBase = serverBase;
  }

  /** HAPI also gives the Organizations and Practitioners of the compartment parameters, so only Patients are kept. */
  Set<String> of(IBaseResource resource) {
    Set<String> owners = new HashSet<>();
    for (IIdType owner : fhirContext.newTerser().getCompartmentOwnersForResource("Patient", resource, (Set<String>) null)) {
      if ("Patient".equals(owner.getResourceType())) {
        owners.add(ServerReference.local(owner.toUnqualifiedVersionless().getValue(), serverBase));
      }
    }
    return owners;
  }

  private static boolean isPersonType(String type) {
    return type != null && Stream.of("Patient", "RelatedPerson")
        .anyMatch(person -> type.equals(person) || type.endsWith("/" + person));
  }

  /**
   * The owners of the record that the reference names. Empty when it names no stored record: only an identifier or a
   * display, or a contained resource. Null when the reference names a Patient or RelatedPerson by identifier only, or when the owners cannot be known: a URL, a type that the server does not
   * support, or a record that is deleted or unknown.
   */
  Set<String> ofReference(Reference target, Map<String, Set<String>> known) {
    String text = ServerReference.local(target.getReference(), serverBase);
    if (text == null || text.isEmpty()) {
      // A person named only by an identifier can be another member.
      return isPersonType(target.getType()) ? null : Set.of();
    }
    if (text.startsWith("#")) {
      return Set.of();
    }
    Matcher matcher = RELATIVE_REFERENCE.matcher(text);
    if (!matcher.matches()) {
      return null;
    }
    String type = matcher.group(1);
    String reference = type + "/" + matcher.group(2);
    Set<String> owners = known.get(reference);
    if (owners != null) {
      return owners;
    }
    if ("Patient".equals(type)) {
      return Set.of(reference);
    }
    if (!daoRegistry.isResourceTypeSupported(type)) {
      return null;
    }
    try {
      return of(daoRegistry.getResourceDao(type).read(new IdType(reference), requestDetails));
    } catch (ResourceNotFoundException | ResourceGoneException e) {
      return null;
    }
  }

}
