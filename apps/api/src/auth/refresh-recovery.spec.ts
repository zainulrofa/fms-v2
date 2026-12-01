import { describe, expect, it } from "vitest";
import { hashesEqual } from "./refresh-recovery.js";

const validHash = "a".repeat(64);

describe("hashesEqual", () => {
  it("mengembalikan true untuk dua hash SHA-256 hex yang sama", () => {
    expect(hashesEqual(validHash, validHash)).toBe(true);
  });

  it("menerima hexadecimal uppercase yang sama", () => {
    const uppercaseHash = validHash.toUpperCase();

    expect(hashesEqual(uppercaseHash, uppercaseHash)).toBe(true);
  });

  it("mengembalikan false untuk dua hash SHA-256 hex yang berbeda", () => {
    expect(hashesEqual(validHash, "b".repeat(64))).toBe(false);
  });

  it.each([
    ["karakter non-hex", "g".repeat(64)],
    ["panjang kurang dari 64", "a".repeat(63)],
    ["panjang lebih dari 64", "a".repeat(65)],
    ["string kosong", ""],
    ["prefix 0x", `0x${"a".repeat(62)}`],
  ])("mengembalikan false untuk input %s", (_case, malformed) => {
    expect(hashesEqual(malformed, validHash)).toBe(false);
    expect(hashesEqual(validHash, malformed)).toBe(false);
  });
});
