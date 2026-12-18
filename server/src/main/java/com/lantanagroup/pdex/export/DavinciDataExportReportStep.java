package com.lantanagroup.pdex.export;

import javax.annotation.Nonnull;

import com.lantanagroup.pdex.common.AsyncJobResults;

import ca.uhn.fhir.batch2.api.ChunkExecutionDetails;
import ca.uhn.fhir.batch2.api.IJobDataSink;
import ca.uhn.fhir.batch2.api.IReductionStepWorker;
import ca.uhn.fhir.batch2.api.JobExecutionFailedException;
import ca.uhn.fhir.batch2.api.RunOutcome;
import ca.uhn.fhir.batch2.api.StepExecutionDetails;
import ca.uhn.fhir.batch2.model.ChunkOutcome;

/**
 * Writes the report from the one result of the export step. The match report step is not used, because the files and
 * the transaction time must come from the same chunk: a step that writes no file still has a transaction time.
 */
public class DavinciDataExportReportStep
    implements IReductionStepWorker<DavinciDataExportJobParameters, AsyncJobResults, AsyncJobResults> {

  private AsyncJobResults results = new AsyncJobResults();

  @Nonnull
  @Override
  public ChunkOutcome consume(ChunkExecutionDetails<DavinciDataExportJobParameters, AsyncJobResults> theChunkDetails) {
    results = theChunkDetails.getData();
    return ChunkOutcome.SUCCESS();
  }

  @Nonnull
  @Override
  public RunOutcome run(
      @Nonnull StepExecutionDetails<DavinciDataExportJobParameters, AsyncJobResults> theStepExecutionDetails,
      @Nonnull IJobDataSink<AsyncJobResults> theDataSink) throws JobExecutionFailedException {
    results.setOriginalRequestUrl(theStepExecutionDetails.getParameters().getOriginalRequestUrl());
    theDataSink.accept(results);
    return RunOutcome.SUCCESS;
  }

  // The reducer keeps per-job state, so each job gets a new instance.
  @Override
  public IReductionStepWorker<DavinciDataExportJobParameters, AsyncJobResults, AsyncJobResults> newInstance() {
    return new DavinciDataExportReportStep();
  }

}
