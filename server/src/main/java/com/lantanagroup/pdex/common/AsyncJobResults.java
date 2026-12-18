package com.lantanagroup.pdex.common;

import java.util.Date;

import com.fasterxml.jackson.annotation.JsonProperty;

import ca.uhn.fhir.jpa.api.model.BulkExportJobResults;
import lombok.Getter;
import lombok.Setter;

/** The report of a job, with the instant that the data of its files is current at. */
public class AsyncJobResults extends BulkExportJobResults {

  /** Null for a job that does not set it: the manifest then uses the start time of the job. */
  @Getter @Setter
  @JsonProperty
  private Date transactionTime;

}
