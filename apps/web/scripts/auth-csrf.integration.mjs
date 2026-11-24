import assert from "node:assert/strict";

const origin = "http://localhost:3199";
const csrfUrl = `${origin}/api/auth/csrf`;

// 1. Successful CSRF bootstrap
const response = await fetch(csrfUrl, { headers: { origin } });
assert.equal(response.status, 200, "CSRF endpoint returns 200");
const data = await response.json();
assert.ok(data.csrfToken, "Response contains csrfToken");
assert.equal(typeof data.csrfToken, "string");
assert.equal(data.csrfToken.split(".").length, 3, "Token has timestamp.nonce.signature format");

// 2. Cookie verification
const setCookie = response.headers.get("set-cookie") ?? "";
assert.match(setCookie, /fms_csrf=/i, "fms_csrf cookie set");
assert.doesNotMatch(setCookie, /HttpOnly/i, "CSRF cookie must NOT be HttpOnly");
assert.match(setCookie, /SameSite=Lax/i, "CSRF cookie must be SameSite=Lax");
assert.match(setCookie, /Path=\//i, "CSRF cookie path must be /");
assert.doesNotMatch(setCookie, /Domain=/i, "CSRF cookie must be host-only");

// 3. Cache control
assert.match(response.headers.get("cache-control") ?? "", /no-store/i, "CSRF endpoint must be no-store");

// 4. Token reuse on subsequent requests with valid cookie
const cookieMatch = setCookie.match(/(?:^|,\s*)fms_csrf=([^;]+)/i);
assert.ok(cookieMatch);
const existingCookie = cookieMatch[1];

const secondResponse = await fetch(csrfUrl, {
  headers: { origin, cookie: `fms_csrf=${existingCookie}` },
});
assert.equal(secondResponse.status, 200);
const secondData = await secondResponse.json();
assert.equal(secondData.csrfToken, data.csrfToken, "Subsequent call reuses still-valid token");

// 5. Cross-site request rejection
const crossSite = await fetch(csrfUrl, {
  headers: { origin, "sec-fetch-site": "cross-site" },
});
assert.equal(crossSite.status, 403, "cross-site request rejected");

// 6. Cross-origin request rejection
const crossOrigin = await fetch(csrfUrl, {
  headers: { origin: "http://attacker.example" },
});
assert.equal(crossOrigin.status, 403, "cross-origin request rejected");

console.log("CSRF Bootstrap integration: all passed");
