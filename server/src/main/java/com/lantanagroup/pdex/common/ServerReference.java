package com.lantanagroup.pdex.common;

/** References to the resources of this server. */
public final class ServerReference {

  private ServerReference() {
  }

  /**
   * The relative form of a reference with the base of this server. Other references do not change, so a full URL on
   * another server stays a URL and never names a resource of this server. A null or empty base changes no reference.
   */
  public static String local(String reference, String serverBase) {
    if (reference != null && serverBase != null && !serverBase.isEmpty() && reference.startsWith(serverBase + "/")) {
      return reference.substring(serverBase.length() + 1);
    }
    return reference;
  }

}
