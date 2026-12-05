package com.lantanagroup.pdex;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.io.InputStream;

import org.hl7.fhir.instance.model.api.IBaseResource;
import org.hl7.fhir.r4.model.IdType;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;

import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.starter.Application;
import ca.uhn.fhir.rest.api.server.SystemRequestDetails;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, classes = {Application.class}, properties = {
    "spring.datasource.url=jdbc:h2:mem:dbr4-test-data",
    "hapi.fhir.fhir_version=r4",
    "hapi.fhir.cr.enabled=false",
    "hapi.fhir.cdshooks.enabled=false",
    "hapi.fhir.server_address=",
    "hapi.fhir.custom-bean-packages=com.lantanagroup.pdex"
})
class TestDataIT {

  @Autowired
  private DaoRegistry daoRegistry;

  @Autowired
  private FhirContext fhirContext;

  @Test
  void eachDataFileIsLoaded() throws IOException {
    Resource[] files = new PathMatchingResourcePatternResolver().getResources("classpath*:test-data/*.json");
    assertTrue(files.length > 0, "test-data has no files");
    for (Resource file : files) {
      IBaseResource resource;
      try (InputStream in = file.getInputStream()) {
        resource = fhirContext.newJsonParser().parseResource(in);
      }
      String type = fhirContext.getResourceType(resource);
      String id = resource.getIdElement().getIdPart();
      assertDoesNotThrow(() -> read(type, id), file.getFilename() + " is not on the server");
    }
  }

  @Test
  void theIgExamplesStillLoad() {
    assertDoesNotThrow(() -> read("Patient", "1"));
  }

  private IBaseResource read(String type, String id) {
    return daoRegistry.getResourceDao(type).read(new IdType(type, id), new SystemRequestDetails());
  }
}
