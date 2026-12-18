package com.lantanagroup.pdex.export;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import com.lantanagroup.pdex.common.AsyncJobResults;

import ca.uhn.fhir.batch2.api.VoidModel;
import ca.uhn.fhir.batch2.model.JobDefinition;
import ca.uhn.fhir.model.api.IModelJson;

@Configuration
public class DavinciDataExportCtx {

  public static final String DAVINCI_DATA_EXPORT = "DAVINCI_DATA_EXPORT";

  @Bean
  public JobDefinition<DavinciDataExportJobParameters> davinciDataExportJobDefinition() {

    JobDefinition.Builder<IModelJson, VoidModel> builder = JobDefinition.newBuilder();
    builder.setJobDefinitionId(DAVINCI_DATA_EXPORT);
    builder.setJobDescription("PDex Da Vinci Data Export");
    builder.setJobDefinitionVersion(1);

    return builder.setParametersType(DavinciDataExportJobParameters.class)
        .gatedExecution()
        .addFirstStep(
            "export-members",
            "Exports the records of the permitted members of the Group to ndjson Binaries",
            AsyncJobResults.class,
            davinciDataExportStep())
        .addFinalReducerStep(
            "create-report",
            "Creates the completion manifest report",
            AsyncJobResults.class,
            davinciDataExportReportStep())
        .build();
  }

  @Bean
  public DavinciDataExportStep davinciDataExportStep() {
    return new DavinciDataExportStep();
  }

  @Bean
  public DavinciDataExportReportStep davinciDataExportReportStep() {
    return new DavinciDataExportReportStep();
  }

}
