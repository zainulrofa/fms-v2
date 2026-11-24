import assert from "node:assert/strict";

const origin = "http://localhost:3199";
const loginUrl = `${origin}/api/auth/login`;
const logoutUrl = `${origin}/api/auth/logout`;

async function getCsrf() {
  const res = await fetch(`${origin}/api/auth/csrf`, { headers: { origin } });
  assert.equal(res.status, 200, "CSRF bootstrap status");
  const data = await res.json();
  const setCookie = res.headers.get("set-cookie") ?? "";
  const cookieMatch = setCookie.match(/(?:^|,\s*)fms_csrf=([^;]+)/i);
  assert.ok(cookieMatch, "CSRF cookie issued");
  return { token: data.csrfToken, cookie: cookieMatch[1] };
}

async function loginForLogout(email = "logout@example.test", csrf) {
  const response = await fetch(loginUrl, {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/json",
      ...(csrf ? { cookie: `fms_csrf=${csrf.cookie}`, "x-csrf-token": csrf.token } : {}),
    },
    body: JSON.stringify({ email, password: "synthetic-password" }),
  });
  assert.equal(response.status, 200, "setup login status");
  const setCookie = response.headers.get("set-cookie") ?? "";
  const cookie = setCookie.match(/(?:^|,\s*)fms_session=([^;]+)/i)?.[1];
  assert.ok(cookie, "setup login session cookie");
  return cookie;
}

async function logout(sessionCookie, csrf, headers = {}) {
  const cookieHeaders = [];
  if (sessionCookie) cookieHeaders.push(`fms_session=${sessionCookie}`);
  if (csrf) cookieHeaders.push(`fms_csrf=${csrf.cookie}`);

  return fetch(logoutUrl, {
    method: "POST",
    headers: {
      origin,
      ...(cookieHeaders.length > 0 ? { cookie: cookieHeaders.join("; ") } : {}),
      ...(csrf ? { "x-csrf-token": csrf.token } : {}),
      ...headers,
    },
  });
}

function assertCookieDeleted(response) {
  const setCookie = response.headers.get("set-cookie") ?? "";
  assert.match(setCookie, /fms_session=/i);
  assert.match(setCookie, /Max-Age=0|Expires=/i);
  assert.match(setCookie, /; HttpOnly/i);
  assert.match(setCookie, /; SameSite=Lax/i);
  assert.match(setCookie, /; Path=\//i);
  assert.doesNotMatch(setCookie, /; Domain=/i);
}

function assertSafeBody(body) {
  assert.doesNotMatch(body, /synthetic-access-token|synthetic-refresh-token|logout-[\w-]+-access-token|password/i);
  assert.doesNotMatch(body, /synthetic backend detail|stack trace/i);
}

const csrf = await getCsrf();

// Scenario: Logout without CSRF rejected with 403, session not deleted
const successCookieForNoCsrf = await loginForLogout("logout@example.test", csrf);
const withoutCsrf = await fetch(logoutUrl, {
  method: "POST",
  headers: { origin, cookie: `fms_session=${successCookieForNoCsrf}` },
});
assert.equal(withoutCsrf.status, 403, "Logout without CSRF must return 403");
assert.equal(withoutCsrf.headers.has("set-cookie"), false, "403 must not delete session");
console.log("Logout without CSRF rejected: passed");

const noSession = await logout(undefined, csrf);
assert.equal(noSession.status, 200);
assert.deepEqual(await noSession.json(), { loggedOut: true, backendRevoked: false });
assertCookieDeleted(noSession);
console.log("Logout without session: passed");

const unusableSession = await logout("not-a-valid-seal", csrf);
assert.equal(unusableSession.status, 200);
assert.deepEqual(await unusableSession.json(), { loggedOut: true, backendRevoked: false });
assertCookieDeleted(unusableSession);
console.log("Logout without usable access token: passed");

const successCookie = await loginForLogout("logout@example.test", csrf);
const success = await logout(successCookie, csrf);
assert.equal(success.status, 200);
assert.deepEqual(await success.json(), { loggedOut: true, backendRevoked: true });
assertCookieDeleted(success);
console.log("Logout backend revocation: passed");

const invalidCookie = await loginForLogout("logout-invalid@example.test", csrf);
const invalid = await logout(invalidCookie, csrf);
assert.equal(invalid.status, 200);
assert.deepEqual(await invalid.json(), { loggedOut: true, backendRevoked: false });
assertCookieDeleted(invalid);
console.log("Logout invalid/expired/revoked token: passed");

for (const [email, expectedStatus, label] of [
  ["logout-error@example.test", 503, "backend 5xx"],
  ["logout-timeout@example.test", 503, "backend unavailable"],
  ["logout-malformed@example.test", 502, "malformed backend response"],
]) {
  const cookie = await loginForLogout(email, csrf);
  const response = await logout(cookie, csrf);
  assert.equal(response.status, expectedStatus, label);
  const body = await response.text();
  assertSafeBody(body);
  assert.match(body, /backendRevoked":false/);
  assertCookieDeleted(response);
  console.log(`Logout ${label}: passed`);
}

for (const headers of [
  { origin: "http://attacker.example" },
  { origin, "sec-fetch-site": "cross-site" },
]) {
  const cookie = await loginForLogout("logout@example.test", csrf);
  const response = await logout(cookie, csrf, headers);
  assert.equal(response.status, 403);
  assert.equal(response.headers.has("set-cookie"), false, "CSRF rejection must not clear/logout session");
  assertSafeBody(await response.text());
}
console.log("Logout Origin and cross-site rejection: passed");
