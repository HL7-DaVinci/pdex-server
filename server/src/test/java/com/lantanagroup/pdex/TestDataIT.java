package com.lantanagroup.pdex;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.io.InputStream;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import org.hl7.fhir.instance.model.api.IBaseResource;
import org.hl7.fhir.r4.model.IdType;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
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

  @Autowired
  private TestRestTemplate restTemplate;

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
  void thePeopleListHasAProviderOrganizationWithAnNpi() throws IOException {
    JsonNode people = people();
    JsonNode organizations = people.path("organizations");
    assertTrue(organizations.size() > 0, people.toString());
    organizations.forEach(organization -> assertTrue(organization.hasNonNull("npi"), organization.toString()));
    Set<String> organizationIds = new HashSet<>(organizations.findValuesAsText("id"));
    JsonNode practitioners = people.path("practitioners");
    assertTrue(practitioners.findValuesAsText("organization").stream().anyMatch(organizationIds::contains),
        people.toString());
  }

  @Test
  void thePayerOfTheMostListsIsTheFirstOfThePeopleList() throws IOException {
    assertEquals(List.of("payer-a", "payer-c", "payer-b"), people().path("payers").findValuesAsText("id"));
  }

  @Test
  void theIgExamplesStillLoad() {
    assertDoesNotThrow(() -> read("Patient", "1"));
  }

  private JsonNode people() throws IOException {
    HttpHeaders headers = new HttpHeaders();
    headers.add("X-App-Request", "1");
    ResponseEntity<String> response = restTemplate.exchange(
        "/auth/people", HttpMethod.GET, new HttpEntity<>(headers), String.class);
    assertEquals(200, response.getStatusCode().value(), response.getBody());
    return new ObjectMapper().readTree(response.getBody());
  }

  private IBaseResource read(String type, String id) {
    return daoRegistry.getResourceDao(type).read(new IdType(type, id), new SystemRequestDetails());
  }
}
