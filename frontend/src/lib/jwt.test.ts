import { describe, expect, it } from "vitest";
import { decodeJwt } from "./jwt";

const encode = (value: unknown, pad = false) => {
  const bytes = new TextEncoder().encode(
    typeof value === "string" ? value : JSON.stringify(value),
  );
  const base64 = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  return pad ? base64 : base64.replace(/=+$/, "");
};

describe("decodeJwt", () => {
  it("decodes header and payload, with or without padding", () => {
    for (const pad of [false, true]) {
      const token = `${encode({ alg: "none" }, pad)}.${encode({ sub: "a" }, pad)}.sig`;
      expect(decodeJwt(token)).toEqual({
        header: { alg: "none" },
        payload: { sub: "a" },
      });
    }
  });

  it("decodes UTF-8 text", () => {
    const token = `${encode({ a: 1 })}.${encode({ name: "Zoë é" })}.s`;
    expect(decodeJwt(token)?.payload).toEqual({ name: "Zoë é" });
  });

  it("decodes segments that hold - and _", () => {
    const token = `${encode({ a: "??>>" })}.${encode({ b: "~~??>>" })}.s`;
    expect(token).toMatch(/[-_]/);
    expect(decodeJwt(token)).toEqual({
      header: { a: "??>>" },
      payload: { b: "~~??>>" },
    });
  });

  it.each([
    ["an opaque token", "abc123"],
    ["two segments", `${encode({ a: 1 })}.${encode({ b: 1 })}`],
    ["four segments", `${encode({ a: 1 })}.${encode({ b: 1 })}.s.t`],
    ["a payload that is not JSON", `${encode({ a: 1 })}.${encode("text")}.s`],
    ["a payload that is an array", `${encode({ a: 1 })}.${encode([1])}.s`],
    ["a header that is not base64url", `!!!.${encode({ b: 1 })}.s`],
    ["an empty segment", `.${encode({ b: 1 })}.s`],
  ])("gives undefined for %s", (_name, token) => {
    expect(decodeJwt(token)).toBeUndefined();
  });
});
