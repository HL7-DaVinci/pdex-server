package com.lantanagroup.pdex.common;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.hl7.fhir.instance.model.api.IBaseResource;
import org.hl7.fhir.r4.model.Group;
import org.hl7.fhir.r4.model.Identifier;

import com.lantanagroup.pdex.auth.BearerTokenInterceptor;
import com.lantanagroup.pdex.providermembermatch.ProviderMatchGroups;
import com.lantanagroup.pdex.scopes.SmartScope;

import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.param.ParameterUtil;
import ca.uhn.fhir.rest.server.exceptions.ForbiddenOperationException;

/**
 * The Provider Access rules that depend on the access token of a request: the owner value, where a result Group and a
 * result file hold it, and the resource types that the token covers. A request with no claims has no instance, and
 * none of these rules applies to it.
 */
public final class ProviderAccessOwner {

  public static final String IDENTIFIER_SYSTEM = "urn:ietf:rfc:3986";
  public static final String OWNER_LABEL_SYSTEM = "http://example.org/pdex-server/CodeSystem/result-file-owner";
  public static final String TYPE_LABEL_SYSTEM = "http://example.org/pdex-server/CodeSystem/result-file-type";
  // The longest code of a meta.security label that HAPI stores.
  public static final int MAX_OWNER_LENGTH = 200;

  private static final Pattern NPI_FORM = Pattern.compile("urn:oid:2\\.16\\.840\\.1\\.113883\\.4\\.6#([0-9]+)");

  private static final Set<String> RESULT_PROFILES = Set.of(
      ProviderMatchGroups.MATCH_PROFILE, ProviderMatchGroups.NO_MATCH_PROFILE, ProviderMatchGroups.OPT_OUT_PROFILE);

  private final String owner;
  private final String clientId;
  private final List<SmartScope> scopes;

  private ProviderAccessOwner(Map<?, ?> claims) {
    this.owner = claims.get("organization_id") instanceof String value
        && !value.isBlank() && value.length() <= MAX_OWNER_LENGTH ? value : null;
    this.clientId = claims.get("client_id") instanceof String value ? value : null;
    this.scopes = SmartScope.parse(claims.get("scope"));
  }

  /** Null when the request has no claims: the bypass header, the static token, or auth off. */
  public static ProviderAccessOwner of(RequestDetails request) {
    return request.getUserData().get(BearerTokenInterceptor.CLAIMS_KEY) instanceof Map<?, ?> claims
        ? ofClaims(claims) : null;
  }

  public static ProviderAccessOwner ofClaims(Map<?, ?> claims) {
    return new ProviderAccessOwner(claims);
  }

  /** The organization_id claim as sent, or null when it is not a usable owner value. */
  public String owner() {
    return owner;
  }

  /** The digits of an owner value in the NPI form urn:oid:2.16.840.1.113883.4.6#<digits>, or null for another form. */
  public String npi() {
    Matcher matcher = NPI_FORM.matcher(Objects.toString(owner, ""));
    return matcher.matches() ? matcher.group(1) : null;
  }

  /** The owner value. A token with no usable owner value cannot use the Provider Access operations. */
  public String requireOwner() {
    if (owner == null) {
      throw new ForbiddenOperationException("The access token has no usable organization_id claim: it must be a string "
          + "of 1 to " + MAX_OWNER_LENGTH + " characters");
    }
    return owner;
  }

  /** A 403 for a token whose scopes do not cover the request, with the challenge that the scope check also sends. */
  public static ForbiddenOperationException insufficientScope(String message) {
    ForbiddenOperationException exception = new ForbiddenOperationException(message);
    exception.addResponseHeader("WWW-Authenticate", "Bearer error=\"insufficient_scope\"");
    return exception;
  }

  public String clientId() {
    return clientId;
  }

  /** True when a system scope of the type or of * has the letter r. A patient or user scope covers nothing here. */
  public boolean covers(String resourceType) {
    return scopes.stream().anyMatch(scope -> "system".equals(scope.prefix())
        && (resourceType.equals(scope.type()) || "*".equals(scope.type()))
        && scope.permissions().contains("r"));
  }

  /** True when a system scope of the type or of * has any letter. The kick-off of an operation needs it. */
  public boolean hasSystemScopeOn(String resourceType) {
    return scopes.stream().anyMatch(scope -> "system".equals(scope.prefix())
        && (resourceType.equals(scope.type()) || "*".equals(scope.type())));
  }

  /** The covered types of the list, in the order of the list. */
  public List<String> coveredTypes(List<String> resourceTypes) {
    return resourceTypes.stream().filter(this::covers).toList();
  }

  public static Identifier identifier(String owner) {
    return new Identifier().setSystem(IDENTIFIER_SYSTEM).setValue(owner);
  }

  public static boolean holdsOwner(Group group, String owner) {
    return owner != null && group.getIdentifier().stream()
        .anyMatch(i -> IDENTIFIER_SYSTEM.equals(i.getSystem()) && owner.equals(i.getValue()));
  }

  /** True when the resource has one of the three result profiles of $provider-member-match, with any version. */
  public static boolean isResultGroup(IBaseResource resource) {
    return ProviderMatchGroups.hasProfile(resource, RESULT_PROFILES);
  }

  /**
   * False for a result Group that does not hold the owner identifier, and for a resource with an owner label that is
   * not the owner value. A request with no usable owner value sees neither of them.
   */
  public boolean mayShow(IBaseResource resource) {
    if (resource instanceof Group group && isResultGroup(group) && !holdsOwner(group, owner)) {
      return false;
    }
    String label = ownerLabel(resource);
    return label == null || label.equals(owner);
  }

  /** True when the resource has no type label, or the token covers the type of its type label. */
  public boolean coversFile(IBaseResource resource) {
    String type = typeLabel(resource);
    return type == null || (!type.isEmpty() && covers(type));
  }

  /** True when the resource has the owner label of the owner value. */
  public boolean ownsFile(IBaseResource resource) {
    return owner != null && owner.equals(ownerLabel(resource));
  }

  /** True for a result Group and for a resource with an owner label. Only the jobs write them. */
  public static boolean isResult(IBaseResource resource) {
    return (resource instanceof Group && isResultGroup(resource)) || ownerLabel(resource) != null;
  }

  /**
   * The value of the identifier search parameter for the owner identifier. The system and the value are escaped each
   * on its own, so a comma, a pipe or a backslash in the owner value stays part of one token.
   */
  public static String identifierSearchValue(String owner) {
    return ParameterUtil.escape(IDENTIFIER_SYSTEM) + "|" + ParameterUtil.escape(owner);
  }

  /** Adds the owner label, and the type label when the type is not null. */
  public static void addLabels(IBaseResource file, String owner, String resourceType) {
    file.getMeta().addSecurity().setSystem(OWNER_LABEL_SYSTEM).setCode(owner);
    if (resourceType != null) {
      file.getMeta().addSecurity().setSystem(TYPE_LABEL_SYSTEM).setCode(resourceType);
    }
  }

  public static String ownerLabel(IBaseResource file) {
    return label(file, OWNER_LABEL_SYSTEM);
  }

  public static String typeLabel(IBaseResource file) {
    return label(file, TYPE_LABEL_SYSTEM);
  }

  /**
   * The code of the first label of the system, or null when the resource has no such label. A label with no code gives
   * an empty string, which is never an owner value or a type, so no request owns or covers that resource.
   */
  private static String label(IBaseResource file, String system) {
    return file.getMeta().getSecurity().stream()
        .filter(c -> system.equals(c.getSystem()))
        .findFirst()
        .map(c -> Objects.toString(c.getCode(), ""))
        .orElse(null);
  }

}
