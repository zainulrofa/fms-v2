import { getDefaultHttpErrorMessage, getErrorMessage, getHttpErrorKind } from "./errors.ts";

describe("API error normalization", () => {
  it.each([
    [400, "validation"], [401, "unauthorized"], [403, "forbidden"], [404, "not-found"],
    [409, "conflict"], [422, "validation"], [429, "rate-limited"], [500, "server"],
    [502, "unavailable"], [503, "unavailable"], [504, "unavailable"], [418, "http"],
  ])("maps HTTP %i to %s", (status, kind) => {
    expect(getHttpErrorKind(status)).toBe(kind);
    expect(getDefaultHttpErrorMessage(status)).not.toMatch(/stack|token|secret|internal/i);
  });

  it("keeps safe BFF messages and replaces infrastructure details", () => {
    expect(getErrorMessage({ error: "Email atau password salah." }, "fallback")).toBe("Email atau password salah.");
    expect(getErrorMessage({ error: "Prisma error: database.internal" }, "fallback")).toBe("fallback");
    expect(getErrorMessage("<html>stack trace</html>", "fallback")).toBe("fallback");
    expect(getErrorMessage({ message: ["name must be a string", 42] }, "fallback")).toBe("name must be a string");
  });
});
