import { describe, expect, test } from "bun:test";
import { USERNAME_REGEX } from "../constants";
import { imageUrlSchema, sniffImageType } from "../images";
import { sanitizeRichText } from "../sanitize";

describe("sanitizeRichText", () => {
  test("strips scripts and javascript: links", () => {
    const out = sanitizeRichText(
      '<p>hi</p><script>alert(1)</script><a href="javascript:alert(1)">x</a><img src=x onerror=alert(1)>',
    );
    expect(out).not.toContain("<script");
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("onerror");
    expect(out).toContain("<p>hi</p>");
  });
});

describe("sniffImageType", () => {
  test("detects real images by magic bytes, refuses html/svg", () => {
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(
      "image/png",
    );
    expect(sniffImageType(new TextEncoder().encode("<svg xmlns="))).toBeNull();
  });
});

describe("imageUrlSchema", () => {
  test("allows own paths and https, refuses other schemes", () => {
    expect(imageUrlSchema.safeParse("/api/images/abc").success).toBe(true);
    expect(imageUrlSchema.safeParse("https://a.com/x.png").success).toBe(true);
    for (const bad of [
      "javascript:alert(1)",
      "http://a.com/x",
      "//evil.com/x",
      "abc",
    ])
      expect(imageUrlSchema.safeParse(bad).success).toBe(false);
  });
});

describe("USERNAME_REGEX", () => {
  test("rejects doubled separators and bad length", () => {
    expect(USERNAME_REGEX.test("hunter_1")).toBe(true);
    expect(USERNAME_REGEX.test("a..b")).toBe(false);
    expect(USERNAME_REGEX.test("ab")).toBe(false);
  });
});
