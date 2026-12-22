package com.lantanagroup.pdex.export;

import java.util.Set;

import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.IdType;

import com.lantanagroup.pdex.providermembermatch.ProviderMatchGroups;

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

  private static final Set<String> PROVIDER_ACCESS_PROFILES = Set.of(
      ProviderMatchGroups.MATCH_PROFILE,
      ProviderMatchGroups.NO_MATCH_PROFILE,
      ProviderMatchGroups.OPT_OUT_PROFILE,
      ProviderMatchGroups.PROVIDER_GROUP_PROFILE,
      ProviderMatchGroups.TREATMENT_RELATIONSHIP_PROFILE);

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
    if (ProviderMatchGroups.hasProfile(group, PROVIDER_ACCESS_PROFILES)) {
      throw new InvalidRequestException(groupId + " is a Provider Access Group. Use " + groupId + "/"
          + DavinciDataExportProvider.OPERATION_DAVINCI_DATA_EXPORT + " to export its members.");
    }
  }

}
