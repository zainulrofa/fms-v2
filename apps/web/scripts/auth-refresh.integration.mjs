import assert from "node:assert/strict";

const origin = "http://localhost:3199";
const loginUrl = `${origin}/api/auth/login`;
const refreshUrl = `${origin}/api/auth/refresh`;

async function getCsrf() {
  const res = await fetch(`${origin}/api/auth/csrf`, { headers: { origin } });
  assert.equal(res.status, 200, "CSRF bootstrap status");
  const data = await res.json();
  const setCookie = res.headers.get("set-cookie") ?? "";
  const cookieMatch = setCookie.match(/(?:^|,\s*)fms_csrf=([^;]+)/i);
  assert.ok(cookieMatch, "CSRF cookie issued");
  return { token: data.csrfToken, cookie: cookieMatch[1] };
}

async function loginForRefresh(email = "refresh@example.test", csrf) {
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
  return { cookie, setCookie };
}

async function refresh(sessionCookie, csrf) {
  const cookieHeaders = [];
  if (sessionCookie) cookieHeaders.push(`fms_session=${sessionCookie}`);
  if (csrf) cookieHeaders.push(`fms_csrf=${csrf.cookie}`);

  return fetch(refreshUrl, {
    method: "POST",
    headers: {
      origin,
      ...(cookieHeaders.length > 0 ? { cookie: cookieHeaders.join("; ") } : {}),
      ...(csrf ? { "x-csrf-token": csrf.token } : {}),
    },
  });
}

function noTokenBody(body) {
  assert.doesNotMatch(body, /synthetic-access-token|synthetic-refresh-token|rotated-access-token|rotated-refresh-token/i);
}

const csrf = await getCsrf();

// Scenario: Refresh without CSRF rejected with 403
const withoutCsrf = await refresh();
assert.equal(withoutCsrf.status, 403, "Refresh without CSRF must return 403");
console.log("Refresh without CSRF rejected: passed");

// Scenario: Refresh with CSRF but without session returns 401
const noSession = await refresh(undefined, csrf);
assert.equal(noSession.status, 401);
noTokenBody(await noSession.text());
console.log("Refresh without session: passed");

const invalidCookie = await refresh("not-a-valid-seal", csrf);
assert.equal(invalidCookie.status, 401);
noTokenBody(await invalidCookie.text());
console.log("Refresh without usable refresh token: passed");

const { cookie } = await loginForRefresh("refresh@example.test", csrf);
const rotated = await refresh(cookie, csrf);
assert.equal(rotated.status, 200);
const rotatedBody = await rotated.text();
assert.deepEqual(JSON.parse(rotatedBody), { refreshed: true });
noTokenBody(rotatedBody);
const rotatedSetCookie = rotated.headers.get("set-cookie") ?? "";
assert.match(rotatedSetCookie, /; HttpOnly/i);
assert.match(rotatedSetCookie, /; SameSite=Lax/i);
assert.match(rotatedSetCookie, /; Path=\//i);
assert.doesNotMatch(rotatedSetCookie, /; Domain=/i);
const rotatedCookie = rotatedSetCookie.match(/(?:^|,\s*)fms_session=([^;]+)/i)?.[1];
assert.ok(rotatedCookie, "rotated session cookie saved");
const rotatedAgain = await refresh(rotatedCookie, csrf);
assert.equal(rotatedAgain.status, 200, "second refresh uses rotated refresh token");
noTokenBody(await rotatedAgain.text());
console.log("Refresh rotation and secure cookie: passed");

for (const [email, label] of [
  ["refresh-invalid@example.test", "invalid token"],
  ["refresh-expired@example.test", "expired token"],
  ["refresh-reused@example.test", "reused token"],
]) {
  const seeded = await loginForRefresh(email, csrf);
  const response = await refresh(seeded.cookie, csrf);
  assert.equal(response.status, 401, label);
  noTokenBody(await response.text());
  assert.match(response.headers.get("set-cookie") ?? "", /Max-Age=0|Expires=/i, `${label} destroys local session`);
  console.log(`Refresh ${label}: passed`);
}

for (const [email, expectedStatus, label] of [
  ["refresh-error@example.test", 502, "backend 5xx"],
  ["refresh-timeout@example.test", 503, "backend unavailable"],
]) {
  const seeded = await loginForRefresh(email, csrf);
  const response = await refresh(seeded.cookie, csrf);
  assert.equal(response.status, expectedStatus, label);
  const body = await response.text();
  noTokenBody(body);
  assert.doesNotMatch(body, /synthetic backend detail|stack|password/i);
  assert.equal(response.headers.has("set-cookie"), false, `${label} keeps existing session unchanged`);
  console.log(`Refresh ${label}: passed`);
}

const malformedSeed = await loginForRefresh("refresh-malformed@example.test", csrf);
const malformed = await refresh(malformedSeed.cookie, csrf);
assert.equal(malformed.status, 502);
noTokenBody(await malformed.text());
assert.match(malformed.headers.get("set-cookie") ?? "", /Max-Age=0|Expires=/i, "malformed rotation clears the stale session");
console.log("Refresh malformed backend response: passed");

const largeSeed = await loginForRefresh("refresh-large@example.test", csrf);
const saveFailure = await refresh(largeSeed.cookie, csrf);
assert.equal(saveFailure.status, 503);
noTokenBody(await saveFailure.text());
assert.match(saveFailure.headers.get("set-cookie") ?? "", /Max-Age=0|Expires=/i, "failed save clears the stale session");
console.log("Refresh session save failure: passed");
