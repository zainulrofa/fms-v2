import { hasSensitiveProxyQuery, isAllowedProxyRequest } from "./proxy-policy.ts";

const householdId = "123e4567-e89b-12d3-a456-426614174000";
const membershipId = "123e4567-e89b-12d3-a456-426614174001";

describe("BFF backend proxy allowlist", () => {
  it("allows only current household and profile endpoint/method pairs", () => {
    expect(isAllowedProxyRequest("GET", ["households"])).toBe(true);
    expect(isAllowedProxyRequest("POST", ["households"])).toBe(true);
    expect(isAllowedProxyRequest("GET", ["auth", "profile"])).toBe(true);
    expect(isAllowedProxyRequest("DELETE", ["households", householdId, "members", membershipId])).toBe(true);
    expect(isAllowedProxyRequest("PATCH", ["households", "invitations", membershipId, "accept"])).toBe(true);
  });

  it("rejects unknown routes, methods, malformed identifiers, and auth token endpoints", () => {
    expect(isAllowedProxyRequest("GET", ["auth", "login"])).toBe(false);
    expect(isAllowedProxyRequest("POST", ["auth", "refresh"])).toBe(false);
    expect(isAllowedProxyRequest("DELETE", ["households"])).toBe(false);
    expect(isAllowedProxyRequest("GET", ["households", "..", "auth", "profile"])).toBe(false);
    expect(isAllowedProxyRequest("GET", ["households", "not-a-uuid"])).toBe(false);
    expect(isAllowedProxyRequest("PUT", ["households", householdId])).toBe(false);
  });

  it("rejects credentials in query parameter names", () => {
    expect(hasSensitiveProxyQuery(new URLSearchParams("page=2&access_token=secret"))).toBe(true);
    expect(hasSensitiveProxyQuery(new URLSearchParams("refreshToken=secret"))).toBe(true);
    expect(hasSensitiveProxyQuery(new URLSearchParams("page=2&limit=20"))).toBe(false);
  });
});
