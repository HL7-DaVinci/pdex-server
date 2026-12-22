package com.lantanagroup.pdex.export;

import java.util.Date;
import java.util.List;

import com.fasterxml.jackson.annotation.JsonProperty;

import ca.uhn.fhir.model.api.IModelJson;
import lombok.Getter;
import lombok.Setter;

public class DavinciDataExportJobParameters implements IModelJson {

  @Getter @Setter
  @JsonProperty
  private String originalRequestUrl;

  /** Relative and versionless, for example Group/123. */
  @Getter @Setter
  @JsonProperty
  private String groupId;

  /** The base of this server, without a final slash. A reference with this base is a local reference. */
  @Getter @Setter
  @JsonProperty
  private String serverBase;

  @Getter @Setter
  @JsonProperty
  private Date since;

  @Getter @Setter
  @JsonProperty
  private Date until;

  /** The patient references as sent, or null when the request has no patient parameter. */
  @Getter @Setter
  @JsonProperty
  private List<PatientReference> patients;

  /** For a request with claims, only the types that the token covers. */
  @Getter @Setter
  @JsonProperty
  private List<String> resourceTypes;

  @Getter @Setter
  @JsonProperty
  private List<String> typeFilters;

  /** The owner value of the request, or null for a request with no claims. */
  @Getter @Setter
  @JsonProperty
  private String owner;

  public static class PatientReference implements IModelJson {

    /** The reference as the request names it, for the error entry. */
    @Getter @Setter
    @JsonProperty
    private String sent;

    /** The relative Patient reference, or null when the reference cannot name a Patient of this server. */
    @Getter @Setter
    @JsonProperty
    private String patient;

    public PatientReference() {
    }

    public PatientReference(String sent, String patient) {
      this.sent = sent;
      this.patient = patient;
    }
  }

}
