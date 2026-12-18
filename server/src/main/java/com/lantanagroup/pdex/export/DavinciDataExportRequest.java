package com.lantanagroup.pdex.export;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import org.apache.http.NameValuePair;

import ca.uhn.fhir.rest.server.util.MatchUrlUtil;
import ca.uhn.fhir.rest.server.exceptions.InvalidRequestException;

/** The resource types of the export and the checks of _type and _typeFilter that need no server. */
public final class DavinciDataExportRequest {

  /** Types that are found with the patient search parameter of the type. */
  public static final List<String> PATIENT_SEARCH_TYPES = List.of(
      "AllergyIntolerance", "CarePlan", "CareTeam", "Condition", "Coverage", "Device", "DiagnosticReport",
      "DocumentReference", "Encounter", "ExplanationOfBenefit", "Goal", "Immunization", "MedicationDispense",
      "MedicationRequest", "Observation", "Procedure", "QuestionnaireResponse", "RelatedPerson", "ServiceRequest",
      "Specimen");

  /** Types that are exported only when an exported record refers to them. */
  public static final List<String> SUPPORTING_TYPES = List.of(
      "Location", "Medication", "Organization", "Practitioner", "PractitionerRole");

  public static final List<String> ALL_TYPES = Stream.of(
      PATIENT_SEARCH_TYPES.stream(), Stream.of("Patient"), SUPPORTING_TYPES.stream(), Stream.of("Group", "Provenance"))
      .flatMap(s -> s).toList();

  private static final Set<String> ALLOWED_FILTER_PARAMETERS = Set.of("_id", "_tag", "_profile", "_security", "_source");
  private static final Pattern QUERY_START = Pattern.compile(",(?=[A-Za-z]+\\?)");

  private DavinciDataExportRequest() {
  }

  /** The types of the joined _type values, in the order of ALL_TYPES. All types when there is no value. */
  public static List<String> resourceTypes(List<String> typeValues) {
    if (typeValues.isEmpty()) {
      return ALL_TYPES;
    }
    Set<String> requested = new LinkedHashSet<>();
    for (String value : typeValues) {
      for (String type : value.split(",")) {
        String trimmed = type.trim();
        if (!ALL_TYPES.contains(trimmed)) {
          throw new InvalidRequestException("_type: '" + trimmed + "' is not a resource type of this export. Types: "
              + String.join(", ", ALL_TYPES));
        }
        requested.add(trimmed);
      }
    }
    if (SUPPORTING_TYPES.containsAll(requested)) {
      throw new InvalidRequestException("_type: " + String.join(", ", requested)
          + " are exported only when a record of a member refers to them. Add a type that holds member records.");
    }
    return ALL_TYPES.stream().filter(requested::contains).toList();
  }

  /** The queries of the joined _typeFilter values. A comma starts a new query only before a resource type and '?'. */
  public static List<String> splitTypeFilters(List<String> values) {
    List<String> queries = new ArrayList<>();
    for (String value : values) {
      for (String query : QUERY_START.split(value)) {
        queries.add(query.trim());
      }
    }
    return queries;
  }

  /**
   * The resource type of a query, after the checks that the HAPI parser does not do: it ignores a blank value and an
   * unknown parameter that starts with '_'.
   */
  public static String checkTypeFilter(String query, List<String> resourceTypes) {
    int questionMark = query.indexOf('?');
    if (questionMark < 1) {
      throw new InvalidRequestException("_typeFilter: '" + query + "' is not a search query of the form Type?parameters");
    }
    String type = query.substring(0, questionMark);
    if ("Group".equals(type)) {
      throw new InvalidRequestException("_typeFilter: '" + query + "' filters Group, which this export does not filter");
    }
    if (!resourceTypes.contains(type)) {
      throw new InvalidRequestException("_typeFilter: '" + query + "' filters " + type + ", which this export does not "
          + "give for this request");
    }
    List<NameValuePair> parameters = MatchUrlUtil.translateMatchUrl(query);
    if (parameters.isEmpty()) {
      throw new InvalidRequestException("_typeFilter: '" + query + "' has no search parameter");
    }
    for (NameValuePair parameter : parameters) {
      String name = parameter.getName().split("[:.]", 2)[0];
      if (name.startsWith("_") && !ALLOWED_FILTER_PARAMETERS.contains(name)) {
        throw new InvalidRequestException("_typeFilter: '" + query + "' uses " + name + ". Of the parameters that start "
            + "with '_', only " + String.join(", ", ALLOWED_FILTER_PARAMETERS.stream().sorted().toList())
            + " are accepted. Use _since and _until for times");
      }
      if (parameter.getValue() == null || parameter.getValue().isBlank()) {
        throw new InvalidRequestException("_typeFilter: '" + query + "' has no value for " + parameter.getName());
      }
    }
    return type;
  }

}
