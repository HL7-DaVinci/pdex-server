package com.lantanagroup.pdex.common;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.hl7.fhir.r4.model.Binary;
import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.Identifier;
import org.hl7.fhir.r4.model.Patient;
import org.junit.jupiter.api.Test;

import com.lantanagroup.pdex.auth.BearerTokenInterceptor;
import com.lantanagroup.pdex.providermembermatch.ProviderMatchGroups;

import ca.uhn.fhir.rest.api.server.SystemRequestDetails;
import ca.uhn.fhir.rest.server.exceptions.ForbiddenOperationException;

class ProviderAccessOwnerTest {

  private static Map<String, Object> claims(Object organizationId, Object scope) {
    Map<String, Object> claims = new HashMap<>();
    claims.put("organization_id", organizationId);
    claims.put("scope", scope);
    claims.put("client_id", "client-1");
    return claims;
  }

  @Test
  void requestWithNoClaimsHasNoAccess() {
    assertNull(ProviderAccessOwner.of(new SystemRequestDetails()));
  }

  @Test
  void requestWithClaimsGivesTheOwnerValueAsSent() {
    SystemRequestDetails request = new SystemRequestDetails();
    request.getUserData().put(BearerTokenInterceptor.CLAIMS_KEY, claims(" urn:org:a ", "system/*.rs"));

    ProviderAccessOwner access = ProviderAccessOwner.of(request);

    assertNotNull(access);
    assertEquals(" urn:org:a ", access.owner());
    assertEquals(" urn:org:a ", access.requireOwner());
    assertEquals("client-1", access.clientId());
  }

  @Test
  void ownerValueMustBeAStringThatIsNotBlankAndHasAtMost200Characters() {
    assertEquals("a".repeat(200), ProviderAccessOwner.ofClaims(claims("a".repeat(200), null)).owner());
    for (Object refused : new Object[] {null, "", "  ", "a".repeat(201), 42, List.of("urn:org:a")}) {
      ProviderAccessOwner access = ProviderAccessOwner.ofClaims(claims(refused, null));
      assertNull(access.owner(), String.valueOf(refused));
      assertThrows(ForbiddenOperationException.class, access::requireOwner);
    }
  }

  @Test
  void npiIsTheDigitsOfAnOrganizationIdInTheNpiForm() {
    String npiForm = "urn:oid:2.16.840.1.113883.4.6#";
    assertEquals("1234567893", ProviderAccessOwner.ofClaims(claims(npiForm + "1234567893", null)).npi());
    for (Object other : new Object[] {null, 42, "1234567893", npiForm, npiForm + "12a", npiForm + "1,2", npiForm + "1|2",
        npiForm + "1 ", npiForm + "1\n", " " + npiForm + "1", npiForm + "\u0661", npiForm + "1#2",
        "URN:OID:2.16.840.1.113883.4.6#1", "urn:oid:2.16.840.1.113883.4.7#1", "urn:oid:2x16.840.1.113883.4.6#1",
        "urn:oid:2.16.840.1.113883.4.6.1", npiForm + "1".repeat(200)}) {
      assertNull(ProviderAccessOwner.ofClaims(claims(other, null)).npi(), String.valueOf(other));
    }
  }

  @Test
  void ownerIdentifierMatchesOnlyTheExactSystemAndValue() {
    Group group = new Group();
    group.addIdentifier(new Identifier().setSystem("http://hl7.org/fhir/sid/us-npi").setValue("urn:org:a"));
    group.addIdentifier(new Identifier().setSystem(ProviderAccessOwner.IDENTIFIER_SYSTEM).setValue("urn:org:b"));
    assertFalse(ProviderAccessOwner.holdsOwner(group, "urn:org:a"));
    assertFalse(ProviderAccessOwner.holdsOwner(group, "urn:org:B"));
    assertFalse(ProviderAccessOwner.holdsOwner(group, null));

    group.addIdentifier(ProviderAccessOwner.identifier("urn:org:a"));
    assertTrue(ProviderAccessOwner.holdsOwner(group, "urn:org:a"));
  }

  @Test
  void resultProfileIsComparedWithTheVersionRemoved() {
    for (String profile : List.of(ProviderMatchGroups.MATCH_PROFILE, ProviderMatchGroups.NO_MATCH_PROFILE + "|2.2.0",
        ProviderMatchGroups.OPT_OUT_PROFILE)) {
      Group group = new Group();
      group.getMeta().addProfile(profile);
      assertTrue(ProviderAccessOwner.isResultGroup(group), profile);
    }
    Group plain = new Group();
    plain.getMeta().addProfile("http://hl7.org/fhir/us/davinci-atr/StructureDefinition/atr-group");
    assertFalse(ProviderAccessOwner.isResultGroup(plain));
    assertFalse(ProviderAccessOwner.isResultGroup(new Group()));
  }

  @Test
  void labelsOfAResultFileAreAddedAndRead() {
    Binary file = new Binary();
    assertNull(ProviderAccessOwner.ownerLabel(file));
    assertNull(ProviderAccessOwner.typeLabel(file));

    ProviderAccessOwner.addLabels(file, "urn:org:a", "Patient");

    assertEquals("urn:org:a", ProviderAccessOwner.ownerLabel(file));
    assertEquals("Patient", ProviderAccessOwner.typeLabel(file));
    assertEquals(ProviderAccessOwner.OWNER_LABEL_SYSTEM, file.getMeta().getSecurity().get(0).getSystem());
    assertEquals(ProviderAccessOwner.TYPE_LABEL_SYSTEM, file.getMeta().getSecurity().get(1).getSystem());
  }

  @Test
  void fileWithNoTypeGetsOnlyTheOwnerLabel() {
    Binary file = new Binary();
    ProviderAccessOwner.addLabels(file, "urn:org:a", null);
    assertEquals("urn:org:a", ProviderAccessOwner.ownerLabel(file));
    assertNull(ProviderAccessOwner.typeLabel(file));
    assertEquals(1, file.getMeta().getSecurity().size());
  }

  @Test
  void typeIsCoveredByASystemScopeOfTheTypeOrOfStarWithTheLetterR() {
    ProviderAccessOwner access = ProviderAccessOwner.ofClaims(claims("urn:org:a",
        "system/Group.rs system/Patient.r system/Coverage.read system/Condition.s system/Observation.write "
            + "patient/Encounter.rs user/Procedure.rs openid"));
    assertTrue(access.covers("Group"));
    assertTrue(access.covers("Patient"));
    assertTrue(access.covers("Coverage"));
    assertFalse(access.covers("Condition"));
    assertFalse(access.covers("Observation"));
    assertFalse(access.covers("Encounter"));
    assertFalse(access.covers("Procedure"));
    assertEquals(List.of("Patient", "Group", "Coverage"),
        access.coveredTypes(List.of("Patient", "Condition", "Group", "Encounter", "Coverage")));

    ProviderAccessOwner all = ProviderAccessOwner.ofClaims(claims("urn:org:a", "system/*.cruds"));
    assertTrue(all.covers("Provenance"));
    assertFalse(ProviderAccessOwner.ofClaims(claims("urn:org:a", "system/*.s patient/*.rs")).covers("Patient"));
    assertFalse(ProviderAccessOwner.ofClaims(claims("urn:org:a", null)).covers("Patient"));
  }

  @Test
  void resultOfAnotherOwnerIsNotShown() {
    ProviderAccessOwner a = ProviderAccessOwner.ofClaims(claims("urn:org:a", "system/Group.rs"));
    ProviderAccessOwner noOwner = ProviderAccessOwner.ofClaims(claims(null, "system/*.rs"));
    Group resultOfA = new Group();
    resultOfA.getMeta().addProfile(ProviderMatchGroups.MATCH_PROFILE);
    resultOfA.addIdentifier(ProviderAccessOwner.identifier("urn:org:a"));
    Group resultWithNoOwner = new Group();
    resultWithNoOwner.getMeta().addProfile(ProviderMatchGroups.OPT_OUT_PROFILE + "|2.2.0");
    Group plainOfB = new Group().addIdentifier(ProviderAccessOwner.identifier("urn:org:b"));
    Binary fileOfA = new Binary();
    ProviderAccessOwner.addLabels(fileOfA, "urn:org:a", "Patient");

    assertTrue(a.mayShow(resultOfA));
    assertFalse(a.mayShow(resultWithNoOwner));
    assertTrue(a.mayShow(plainOfB));
    assertTrue(a.mayShow(fileOfA));
    assertTrue(a.ownsFile(fileOfA));
    assertTrue(a.mayShow(new Binary()));
    assertFalse(a.ownsFile(new Binary()));
    assertFalse(noOwner.mayShow(resultOfA));
    assertFalse(noOwner.mayShow(fileOfA));
    assertFalse(noOwner.ownsFile(fileOfA));
    assertFalse(ProviderAccessOwner.ofClaims(claims("urn:org:A", null)).mayShow(fileOfA));
  }

  @Test
  void fileTypeMustBeCovered() {
    Binary patientFile = new Binary();
    ProviderAccessOwner.addLabels(patientFile, "urn:org:a", "Patient");
    Binary transmitterFile = new Binary();
    ProviderAccessOwner.addLabels(transmitterFile, "urn:org:a", null);

    ProviderAccessOwner groupOnly = ProviderAccessOwner.ofClaims(claims("urn:org:a", "system/Group.rs system/Binary.rs"));
    assertFalse(groupOnly.coversFile(patientFile));
    assertTrue(groupOnly.coversFile(transmitterFile));
    assertTrue(ProviderAccessOwner.ofClaims(claims("urn:org:a", "system/Patient.r")).coversFile(patientFile));
  }

  @Test
  void resultGroupsAndLabeledResourcesAreResults() {
    Group resultGroup = new Group();
    resultGroup.getMeta().addProfile(ProviderMatchGroups.NO_MATCH_PROFILE);
    Binary labeled = new Binary();
    ProviderAccessOwner.addLabels(labeled, "urn:org:a", null);
    Patient profiled = new Patient();
    profiled.getMeta().addProfile(ProviderMatchGroups.MATCH_PROFILE);

    assertTrue(ProviderAccessOwner.isResult(resultGroup));
    assertTrue(ProviderAccessOwner.isResult(labeled));
    assertFalse(ProviderAccessOwner.isResult(new Group()));
    assertFalse(ProviderAccessOwner.isResult(profiled));
  }

  @Test
  void identifierSearchValueEscapesTheSystemAndTheValueEachOnItsOwn() {
    assertEquals("urn:ietf:rfc:3986|urn:org:a", ProviderAccessOwner.identifierSearchValue("urn:org:a"));
    assertEquals("urn:ietf:rfc:3986|urn:org:a\\,b\\|c\\\\d\\$e",
        ProviderAccessOwner.identifierSearchValue("urn:org:a,b|c\\d$e"));
  }

  @Test
  void ownerLabelWithNoCodeIsAResultThatNoRequestOwns() {
    Binary file = new Binary();
    file.getMeta().addSecurity().setSystem(ProviderAccessOwner.OWNER_LABEL_SYSTEM);
    file.getMeta().addSecurity().setSystem(ProviderAccessOwner.TYPE_LABEL_SYSTEM);
    ProviderAccessOwner a = ProviderAccessOwner.ofClaims(claims("urn:org:a", "system/*.rs"));

    assertTrue(ProviderAccessOwner.isResult(file));
    assertFalse(a.mayShow(file));
    assertFalse(a.ownsFile(file));
    assertFalse(a.coversFile(file));
  }

  @Test
  void operationNeedsASystemScopeOnGroupOrStarWithAnyLetter() {
    for (String scope : List.of("system/Group.s", "system/Group.r", "system/Group.u", "system/*.rs")) {
      assertTrue(ProviderAccessOwner.ofClaims(claims("urn:org:a", scope)).hasSystemScopeOn("Group"), scope);
    }
    for (String scope : List.of("user/Group.r system/Patient.r", "patient/Group.rs", "system/Patient.rs")) {
      assertFalse(ProviderAccessOwner.ofClaims(claims("urn:org:a", scope)).hasSystemScopeOn("Group"), scope);
    }
  }

}
