package com.lantanagroup.pdex.providermembermatch;

import java.util.Date;

import com.fasterxml.jackson.annotation.JsonProperty;

import ca.uhn.fhir.model.api.IModelJson;
import lombok.Getter;
import lombok.Setter;

public class ProviderMemberMatchJobParameters implements IModelJson {

  @Getter @Setter
  @JsonProperty
  private String requestParameters;

  @Getter @Setter
  @JsonProperty
  private String originalRequestUrl;

  @Getter @Setter
  @JsonProperty
  private Date requestDate;

  @Getter @Setter
  @JsonProperty
  private String payerOrganization;

  @Getter @Setter
  @JsonProperty
  private String serverBase;

  /** The owner value of the request, or null for a request with no claims. */
  @Getter @Setter
  @JsonProperty
  private String owner;

}
