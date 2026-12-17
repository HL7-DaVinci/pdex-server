package com.lantanagroup.pdex.providermembermatch;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import ca.uhn.fhir.batch2.api.VoidModel;
import ca.uhn.fhir.batch2.jobs.export.models.BulkExportBinaryFileId;
import ca.uhn.fhir.batch2.model.JobDefinition;
import ca.uhn.fhir.jpa.api.model.BulkExportJobResults;
import ca.uhn.fhir.model.api.IModelJson;

@Configuration
public class ProviderMemberMatchCtx {

  public static final String PROVIDER_MEMBER_MATCH = "PROVIDER_MEMBER_MATCH";

  @Bean
  public JobDefinition<ProviderMemberMatchJobParameters> providerMemberMatchJobDefinition() {

    JobDefinition.Builder<IModelJson, VoidModel> builder = JobDefinition.newBuilder();
    builder.setJobDefinitionId(PROVIDER_MEMBER_MATCH);
    builder.setJobDescription("PDex Provider Member Match");
    builder.setJobDefinitionVersion(1);

    return builder.setParametersType(ProviderMemberMatchJobParameters.class)
        .gatedExecution()
        .addFirstStep(
            "match-members",
            "Matches submitted members and writes result Groups to an ndjson Binary",
            BulkExportBinaryFileId.class,
            providerMemberMatchStep())
        .addFinalReducerStep(
            "create-report",
            "Creates the completion manifest report",
            BulkExportJobResults.class,
            providerMemberMatchReportStep())
        .build();
  }

  @Bean
  public ProviderMemberMatchStep providerMemberMatchStep() {
    return new ProviderMemberMatchStep();
  }

  @Bean
  public ProviderMemberMatchReportStep providerMemberMatchReportStep() {
    return new ProviderMemberMatchReportStep();
  }

}
