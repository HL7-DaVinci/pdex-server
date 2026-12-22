package com.lantanagroup.pdex.common;

import java.nio.charset.StandardCharsets;

import org.hl7.fhir.r4.model.Binary;

import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.rest.api.Constants;
import ca.uhn.fhir.rest.api.server.RequestDetails;

/** Stores a result file of an async job. */
public final class NdjsonFile {

  private NdjsonFile() {}

  /**
   * Returns the relative reference of the stored Binary. A null owner is a request with no claims, and its file gets
   * no label. A null type label gives a file that the owner reads with any scopes.
   */
  public static String store(DaoRegistry daoRegistry, String ndjson, String owner, String typeLabel,
      RequestDetails requestDetails) {
    Binary binary = new Binary();
    binary.setContentType(Constants.CT_FHIR_NDJSON);
    binary.setContent(ndjson.getBytes(StandardCharsets.UTF_8));
    if (owner != null) {
      ProviderAccessOwner.addLabels(binary, owner, typeLabel);
    }
    return daoRegistry.getResourceDao(Binary.class).create(binary, requestDetails).getId()
        .toUnqualifiedVersionless().getValue();
  }

}
