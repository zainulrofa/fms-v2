import assert from "node:assert/strict";

const origin = "http://localhost:3199";
const endpoint = `${origin}/api/auth/login`;

async function getCsrf() {
  const res = await fetch(`${origin}/api/auth/csrf`, { headers: { origin } });
  assert.equal(res.status, 200, "CSRF bootstrap status");
  const data = await res.json();
  const setCookie = res.headers.get("set-cookie") ?? "";
  const cookieMatch = setCookie.match(/(?:^|,\s*)fms_csrf=([^;]+)/i);
  assert.ok(cookieMatch, "CSRF cookie issued");
  return { token: data.csrfToken, cookie: cookieMatch[1] };
}

async function login(email, csrf) {
  const headers = { origin, "content-type": "application/json" };
  if (csrf) {
    headers["cookie"] = `fms_csrf=${csrf.cookie}`;
    headers["x-csrf-token"] = csrf.token;
  }
  return fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({ email, password: "synthetic-password" }),
  });
}

function noAuthCookie(response) {
  const setCookie = response.headers.get("set-cookie") ?? "";
  assert.doesNotMatch(setCookie, /(?:^|,\s*)fms_session=/i, "failure must not issue an auth session cookie");
}

// Scenario: Request without CSRF token is rejected with 403
const withoutCsrf = await login("success@example.test");
assert.equal(withoutCsrf.status, 403, "Login without CSRF must return 403");
assert.match(await withoutCsrf.text(), /Permintaan tidak valid/);
noAuthCookie(withoutCsrf);
console.log("Login without CSRF rejected: passed");

// Scenario: Request with mismatched CSRF token is rejected with 403
const bootstrapCsrf = await getCsrf();
const mismatchedCsrf = await fetch(endpoint, {
  method: "POST",
  headers: {
    origin,
    "content-type": "application/json",
    cookie: `fms_csrf=${bootstrapCsrf.cookie}`,
    "x-csrf-token": "tampered-token",
  },
  body: JSON.stringify({ email: "success@example.test", password: "synthetic-password" }),
});
assert.equal(mismatchedCsrf.status, 403, "Login with mismatched CSRF must return 403");
noAuthCookie(mismatchedCsrf);
console.log("Login with mismatched CSRF rejected: passed");

// Valid CSRF for remaining scenarios
const csrf = await getCsrf();

const success = await login("success@example.test", csrf);
assert.equal(success.status, 200, "A: status");
const json = await success.json();
assert.deepEqual(json, { user: { id: "synthetic-user", name: "Synthetic User", email: "success@example.test" } }, "A: only selected identity is returned");
assert.doesNotMatch(JSON.stringify(json), /synthetic-access-token|synthetic-refresh-token/, "A: tokens absent from JSON");
const setCookie = success.headers.get("set-cookie");
assert.ok(setCookie, "A: cookie issued");
assert.match(setCookie, /; HttpOnly/i);
assert.match(setCookie, /; SameSite=Lax/i);
assert.match(setCookie, /; Path=\//i);
assert.doesNotMatch(setCookie, /; Domain=/i);
assert.doesNotMatch(success.url, /synthetic|token/i);
console.log("A login success: passed");

const wrong = await login("wrong@example.test", csrf);
assert.equal(wrong.status, 401);
assert.match((await wrong.text()), /Email atau password salah/);
noAuthCookie(wrong);
console.log("B credentials rejected: passed");

const backendError = await login("error@example.test", csrf);
assert.equal(backendError.status, 502);
const backendErrorBody = await backendError.text();
assert.match(backendErrorBody, /Login tidak dapat diproses/);
assert.doesNotMatch(backendErrorBody, /synthetic backend detail|synthetic-access-token/);
noAuthCookie(backendError);
console.log("C backend 500: passed");

const timeout = await login("timeout@example.test", csrf);
assert.equal(timeout.status, 503);
const timeoutBody = await timeout.text();
assert.match(timeoutBody, /Layanan login tidak tersedia/);
assert.doesNotMatch(timeoutBody, /synthetic|token/);
noAuthCookie(timeout);
console.log("C backend disconnect: passed");

const oversized = await login("large@example.test", csrf);
assert.equal(oversized.status, 503);
const oversizedBody = await oversized.text();
assert.match(oversizedBody, /Layanan login tidak tersedia/);
assert.doesNotMatch(oversizedBody, /A{20}|R{20}|token/i);
noAuthCookie(oversized);
console.log("D session save size failure: passed");
