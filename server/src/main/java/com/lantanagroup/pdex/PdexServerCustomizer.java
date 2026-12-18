package com.lantanagroup.pdex;

import org.springframework.stereotype.Component;

import ca.uhn.fhir.batch2.api.IJobCoordinator;
import ca.uhn.fhir.batch2.api.IJobPersistence;
import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.searchparam.MatchUrlService;
import ca.uhn.fhir.jpa.starter.AppProperties;
import ca.uhn.fhir.rest.server.RestfulServer;
import com.lantanagroup.pdex.auth.AuthResourceProperties;
import com.lantanagroup.pdex.bulkmembermatch.BulkMemberMatchProvider;
import com.lantanagroup.pdex.common.AsyncJobStatus;
import com.lantanagroup.pdex.common.PayerResolver;
import com.lantanagroup.pdex.export.DavinciDataExportProvider;
import com.lantanagroup.pdex.export.ProviderAccessGroupExportBlock;
import com.lantanagroup.pdex.providermembermatch.ProviderMemberMatchProvider;
import com.lantanagroup.pdex.resourceProvider.MemberMatchProvider;

/**
 * Registers the PDex operations and interceptors on the RestfulServer that the HAPI starter builds.
 * Runs during context startup, before the servlet container starts serving requests.
 */
@Component
public class PdexServerCustomizer {

  public PdexServerCustomizer(
      RestfulServer server,
      DaoRegistry daoRegistry,
      IJobCoordinator jobCoordinator,
      MemberMatchProvider memberMatchProvider,
      AppProperties appProperties,
      IJobPersistence jobPersistence,
      AuthResourceProperties authProperties,
      MatchUrlService matchUrlService) {

    FhirContext ctx = server.getFhirContext();
    server.registerProvider(memberMatchProvider);
    server.registerProvider(new BulkMemberMatchProvider(ctx, daoRegistry, jobCoordinator));
    AsyncJobStatus asyncJobStatus = new AsyncJobStatus(ctx, daoRegistry, jobCoordinator, jobPersistence, authProperties.isEnabled());
    PayerResolver payerResolver = new PayerResolver(daoRegistry);
    server.registerProvider(new ProviderMemberMatchProvider(ctx, jobCoordinator, asyncJobStatus, payerResolver));
    server.registerProvider(new DavinciDataExportProvider(ctx, daoRegistry, jobCoordinator, asyncJobStatus, payerResolver,
        matchUrlService));
    server.registerInterceptor(new ProviderAccessGroupExportBlock(daoRegistry));

    server.registerInterceptor(new CapabilityStatementCustomizer(appProperties));
  }
}
