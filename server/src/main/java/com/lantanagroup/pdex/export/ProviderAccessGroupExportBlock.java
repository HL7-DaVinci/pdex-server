package com.lantanagroup.pdex.export;

import java.util.Set;

import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.IdType;

import ca.uhn.fhir.interceptor.api.Hook;
import ca.uhn.fhir.interceptor.api.Interceptor;
import ca.uhn.fhir.interceptor.api.Pointcut;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.rest.api.server.SystemRequestDetails;
import ca.uhn.fhir.rest.api.server.bulk.BulkExportJobParameters;
import ca.uhn.fhir.rest.server.exceptions.InvalidRequestException;

/** Refuses the generic Group/[id]/$export on a Group of Provider Access, which has its own export operation. */
@Interceptor
public class ProviderAccessGroupExportBlock {

  private static final String PDEX_SD = "http://hl7.org/fhir/us/davinci-pdex/StructureDefinition/";
  private static final Set<String> PROVIDER_ACCESS_PROFILES = Set.of(
      PDEX_SD + "pdex-provider-member-match",
      PDEX_SD + "pdex-provider-member-no-match",
      PDEX_SD + "pdex-member-opt-out",
      PDEX_SD + "pdex-provider-group",
      PDEX_SD + "pdex-treatment-relationship");

  private final DaoRegistry daoRegistry;

  public ProviderAccessGroupExportBlock(DaoRegistry daoRegistry) {
    this.daoRegistry = daoRegistry;
  }

  @Hook(Pointcut.STORAGE_INITIATE_BULK_EXPORT)
  public void refuseProviderAccessGroup(BulkExportJobParameters theParameters) {
    if (theParameters.getExportStyle() != BulkExportJobParameters.ExportStyle.GROUP || theParameters.getGroupId() == null) {
      return;
    }
    String groupId = "Group/" + new IdType(theParameters.getGroupId()).getIdPart();
    Group group = daoRegistry.getResourceDao(Group.class).read(new IdType(groupId), new SystemRequestDetails());
    boolean providerAccess = group.getMeta().getProfile().stream()
        .anyMatch(p -> p.hasValue() && PROVIDER_ACCESS_PROFILES.contains(p.getValue().split("\\|", 2)[0]));
    if (providerAccess) {
      throw new InvalidRequestException(groupId + " is a Provider Access Group. Use " + groupId + "/"
          + DavinciDataExportProvider.OPERATION_DAVINCI_DATA_EXPORT + " to export its members.");
    }
  }

}
