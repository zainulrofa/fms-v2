import assert from "node:assert/strict";

const origin = "http://localhost:3199";

async function getCsrf() {
  const res = await fetch(`${origin}/api/auth/csrf`, { headers: { origin } });
  assert.equal(res.status, 200, "CSRF bootstrap status");
  const data = await res.json();
  const setCookie = res.headers.get("set-cookie") ?? "";
  const cookieMatch = setCookie.match(/(?:^|,\s*)fms_csrf=([^;]+)/i);
  assert.ok(cookieMatch, "CSRF cookie issued");
  return { token: data.csrfToken, cookie: cookieMatch[1] };
}

async function request(path, method = "GET", headers = {}, csrf) {
  const cookieHeaders = [];
  if (csrf) cookieHeaders.push(`fms_csrf=${csrf.cookie}`);

  return fetch(`${origin}${path}`, {
    method,
    headers: {
      ...(method !== "GET" ? { origin } : {}),
      ...(cookieHeaders.length > 0 ? { cookie: cookieHeaders.join("; ") } : {}),
      ...(csrf ? { "x-csrf-token": csrf.token } : {}),
      ...headers,
    },
  });
}

// 1. GET requests do NOT require CSRF token
const privateRoute = await request("/api/proxy/households");
assert.equal(privateRoute.status, 401);
assert.deepEqual(await privateRoute.json(), { error: "Autentikasi diperlukan." });
console.log("Proxy requires server session: passed");

for (const path of ["/api/proxy/auth/login", "/api/proxy/auth/refresh", "/api/proxy/arbitrary"]) {
  const response = await request(path);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "Endpoint tidak tersedia." });
}
console.log("Proxy route allowlist: passed");

// 2. Mutating requests WITHOUT CSRF token must be rejected with 403
const postWithoutCsrf = await request("/api/proxy/households", "POST", { "content-type": "application/json" });
assert.equal(postWithoutCsrf.status, 403, "Proxy mutation without CSRF must return 403");
console.log("Proxy mutation without CSRF rejected: passed");

// 3. Mutating requests with mismatched CSRF token must be rejected with 403
const csrf = await getCsrf();
const postMismatchedCsrf = await fetch(`${origin}/api/proxy/households`, {
  method: "POST",
  headers: {
    origin,
    "content-type": "application/json",
    cookie: `fms_csrf=${csrf.cookie}`,
    "x-csrf-token": "wrong-token",
  },
});
assert.equal(postMismatchedCsrf.status, 403, "Proxy mutation with mismatched CSRF must return 403");
console.log("Proxy mutation with mismatched CSRF rejected: passed");

// 4. Mutating request with valid CSRF token but without session reaches authentication check (401)
const postWithValidCsrf = await request("/api/proxy/households", "POST", { "content-type": "application/json" }, csrf);
assert.equal(postWithValidCsrf.status, 401, "Proxy mutation with valid CSRF reaches session check (401)");
assert.deepEqual(await postWithValidCsrf.json(), { error: "Autentikasi diperlukan." });
console.log("Proxy mutation with valid CSRF token passes CSRF barrier: passed");

const invalidOrigin = await request("/api/proxy/households", "POST", { origin: "http://attacker.example" }, csrf);
assert.equal(invalidOrigin.status, 403);
console.log("Proxy rejects invalid Origin: passed");

const crossSite = await request("/api/proxy/households", "GET", { "sec-fetch-site": "cross-site" });
assert.equal(crossSite.status, 403);
console.log("Proxy rejects cross-site request: passed");

const queryToken = await request("/api/proxy/households?access_token=synthetic-token");
assert.equal(queryToken.status, 400);
const queryTokenBody = await queryToken.text();
assert.doesNotMatch(queryTokenBody, /synthetic-token/);
console.log("Proxy rejects credentials in query: passed");
