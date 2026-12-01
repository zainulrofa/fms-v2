import test from "node:test";
import assert from "node:assert/strict";
import { getIronSession, sealData, unsealData, webCookies } from "iron-session";
import { serialize } from "cookie";

const LIMIT = 4096;
const password = "a".repeat(32);
const cookieName = "fms_session";
const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 604800 };

function serializedSeal(seal) {
  const value = serialize(cookieName, seal, cookieOptions);
  const pair = value.split(";", 1)[0];
  return { header: value, pair, bytes: Buffer.byteLength(pair, "utf8") };
}

async function findBySize(predicate) {
  for (let length = 0; length <= 5000; length++) {
    const payload = { accessToken: "x".repeat(length), refreshToken: "synthetic-refresh-token", user: { id: "id", name: "Name", email: "a@b.test" } };
    const seal = await sealData(payload, { password, ttl: 604800 });
    const result = serializedSeal(seal);
    if (predicate(result.bytes)) return { ...result, seal, payload };
  }
  return undefined;
}

test("public sealData + cookie.serialize produce actual encrypted cookie pairs around boundary", async () => {
  const below = await findBySize((bytes) => bytes < LIMIT);
  const exact = await findBySize((bytes) => bytes === LIMIT);
  const above = await findBySize((bytes) => bytes > LIMIT);
  assert.ok(below && exact && above, "Could not produce all three sizes from sealed payloads");
  for (const item of [below, exact, above]) {
    assert.deepEqual(await unsealData(item.seal, { password, ttl: 604800 }), item.payload);
    assert.equal(item.bytes, Buffer.byteLength(`${cookieName}=${item.seal}`, "utf8"));
  }
  console.log(`sealed pair sizes: below=${below.bytes}, exact=${exact.bytes}, above=${above.bytes}`);
});

test("getIronSession save accepts below-boundary cookie and rejects over-boundary without writing", async () => {
  async function save(token) {
    const request = new Request("https://fms.example/");
    const headers = new Headers();
    const session = await getIronSession(webCookies(request, headers), {
      password, cookieName, ttl: 604800, cookieOptions,
    });
    session.accessToken = token;
    session.refreshToken = "synthetic-refresh-token";
    session.user = { id: "id", name: "Name", email: "a@b.test" };
    return { headers, save: session.save };
  }

  const under = await save("x".repeat(10));
  await under.save();
  assert.ok(under.headers.has("set-cookie"));

  const overSealed = await findBySize((bytes) => bytes > LIMIT);
  assert.ok(overSealed);
  const over = await save(overSealed.payload.accessToken);
  await assert.rejects(over.save(), /Cookie length is too big/);
  assert.equal(over.headers.has("set-cookie"), false);
});

test("restores the sealed session from its cookie on a fresh request", async () => {
  const firstRequest = new Request("https://fms.example/login");
  const firstHeaders = new Headers();
  const firstSession = await getIronSession(webCookies(firstRequest, firstHeaders), {
    password,
    cookieName,
    ttl: 604800,
    cookieOptions,
  });

  firstSession.accessToken = "synthetic-access-token";
  firstSession.refreshToken = "synthetic-refresh-token";
  firstSession.user = { id: "synthetic-user", name: "Synthetic User", email: "user@example.test" };
  await firstSession.save();

  const setCookie = firstHeaders.get("set-cookie");
  assert.ok(setCookie);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /Secure/i);
  const cookiePair = setCookie.split(";", 1)[0];

  const secondRequest = new Request("https://fms.example/households", {
    headers: { cookie: cookiePair },
  });
  const restoredSession = await getIronSession(
    webCookies(secondRequest, new Headers()),
    { password, cookieName, ttl: 604800, cookieOptions },
  );

  assert.equal(restoredSession.accessToken, "synthetic-access-token");
  assert.equal(restoredSession.refreshToken, "synthetic-refresh-token");
  assert.deepEqual(restoredSession.user, {
    id: "synthetic-user",
    name: "Synthetic User",
    email: "user@example.test",
  });
});
