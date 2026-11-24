import assert from "node:assert/strict";

const origin = "http://localhost:3199";
const endpoint = `${origin}/api/auth/register`;

async function getCsrf() {
  const res = await fetch(`${origin}/api/auth/csrf`, { headers: { origin } });
  assert.equal(res.status, 200, "CSRF bootstrap status");
  const data = await res.json();
  const setCookie = res.headers.get("set-cookie") ?? "";
  const cookieMatch = setCookie.match(/(?:^|,\s*)fms_csrf=([^;]+)/i);
  assert.ok(cookieMatch, "CSRF cookie issued");
  return { token: data.csrfToken, cookie: cookieMatch[1] };
}

async function register(email, overrides = {}, csrf) {
  const headers = { origin, "content-type": "application/json" };
  if (csrf) {
    headers["cookie"] = `fms_csrf=${csrf.cookie}`;
    headers["x-csrf-token"] = csrf.token;
  }
  return fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({ name: "Synthetic User", email, password: "synthetic-password", ...overrides }),
  });
}

function noSessionCookie(response) {
  assert.doesNotMatch(response.headers.get("set-cookie") ?? "", /(?:^|,\s*)fms_session=/i);
}

// Scenario: Register without CSRF rejected with 403
const withoutCsrf = await register("new@example.test");
assert.equal(withoutCsrf.status, 403, "Register without CSRF must return 403");
noSessionCookie(withoutCsrf);
console.log("Register without CSRF rejected: passed");

// Scenario: Register with mismatched CSRF rejected with 403
const bootstrapCsrf = await getCsrf();
const mismatched = await fetch(endpoint, {
  method: "POST",
  headers: {
    origin,
    "content-type": "application/json",
    cookie: `fms_csrf=${bootstrapCsrf.cookie}`,
    "x-csrf-token": "wrong-token",
  },
  body: JSON.stringify({ name: "Synthetic User", email: "new@example.test", password: "synthetic-password" }),
});
assert.equal(mismatched.status, 403, "Register with mismatched CSRF must return 403");
noSessionCookie(mismatched);
console.log("Register with mismatched CSRF rejected: passed");

const csrf = await getCsrf();

const success = await register("new@example.test", {}, csrf);
assert.equal(success.status, 201);
const successBody = await success.json();
assert.deepEqual(successBody, { user: { id: "synthetic-user", name: "Synthetic User", email: "new@example.test" } });
assert.doesNotMatch(JSON.stringify(successBody), /token|password|createdAt/i);
noSessionCookie(success);
console.log("Register success: passed");

const invalid = await register("bad-email", { password: "short" }, csrf);
assert.equal(invalid.status, 400);
noSessionCookie(invalid);
console.log("Register validation: passed");

const conflict = await register("taken@example.test", {}, csrf);
assert.equal(conflict.status, 409);
assert.match(await conflict.text(), /Email sudah terdaftar/);
noSessionCookie(conflict);
console.log("Register conflict: passed");

const backendError = await register("error@example.test", {}, csrf);
assert.equal(backendError.status, 502);
const errorBody = await backendError.text();
assert.match(errorBody, /Registrasi tidak dapat diproses/);
assert.doesNotMatch(errorBody, /synthetic backend detail|token|password/i);
noSessionCookie(backendError);
console.log("Register backend error: passed");

const unavailable = await register("timeout@example.test", {}, csrf);
assert.equal(unavailable.status, 503);
const unavailableBody = await unavailable.text();
assert.match(unavailableBody, /Layanan registrasi tidak tersedia/);
assert.doesNotMatch(unavailableBody, /synthetic|token|password/i);
noSessionCookie(unavailable);
console.log("Register backend unavailable: passed");
