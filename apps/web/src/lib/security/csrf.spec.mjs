import {
  CSRF_COOKIE_BASE_NAME,
  CSRF_COOKIE_HOST_PREFIX,
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  CSRF_TOKEN_TTL_MS,
  CLOCK_SKEW_TOLERANCE_MS,
  CsrfConfigurationError,
  AppOriginConfigurationError,
  generateCsrfToken,
  getCsrfCookieName,
  getCsrfCookieOptions,
  getCsrfSecret,
  getTrustedAppOrigin,
  timingSafeStringEqual,
  validateCsrfToken,
  validateRequestOrigin,
  verifyCsrfProtection,
} from "./csrf.ts";

describe("CSRF Protection Module", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.SESSION_SECRET = "test-session-secret-at-least-32-chars-long";
    delete process.env.CSRF_SECRET;
    delete process.env.APP_ORIGIN;
    process.env.NODE_ENV = "test";
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe("Secret Derivation & Configuration", () => {
    it("derives a distinct 32-byte key from SESSION_SECRET", () => {
      const secret = getCsrfSecret();
      expect(Buffer.isBuffer(secret)).toBe(true);
      expect(secret.length).toBe(32);
      expect(secret.toString("utf8")).not.toBe(process.env.SESSION_SECRET);
    });

    it("uses CSRF_SECRET directly when provided and sufficiently long", () => {
      const customSecret = "custom-csrf-secret-with-adequate-length-32";
      process.env.CSRF_SECRET = customSecret;
      const secret = getCsrfSecret();
      expect(secret.toString("utf8")).toBe(customSecret);
    });

    it("throws CsrfConfigurationError when CSRF_SECRET is too short", () => {
      process.env.CSRF_SECRET = "short";
      expect(() => getCsrfSecret()).toThrow(CsrfConfigurationError);
    });

    it("throws CsrfConfigurationError when SESSION_SECRET is missing or too short", () => {
      delete process.env.SESSION_SECRET;
      expect(() => getCsrfSecret()).toThrow(CsrfConfigurationError);

      process.env.SESSION_SECRET = "short";
      expect(() => getCsrfSecret()).toThrow(CsrfConfigurationError);
    });
  });

  describe("Trusted Application Origin (APP_ORIGIN)", () => {
    it("returns null when APP_ORIGIN is unset in development/test", () => {
      process.env.NODE_ENV = "development";
      delete process.env.APP_ORIGIN;
      expect(getTrustedAppOrigin()).toBeNull();
    });

    it("throws AppOriginConfigurationError when APP_ORIGIN is unset in production", () => {
      process.env.NODE_ENV = "production";
      delete process.env.APP_ORIGIN;
      expect(() => getTrustedAppOrigin()).toThrow(AppOriginConfigurationError);
    });

    it("parses and normalizes valid APP_ORIGIN", () => {
      process.env.APP_ORIGIN = "https://fms.example.com";
      expect(getTrustedAppOrigin()).toBe("https://fms.example.com");

      process.env.APP_ORIGIN = "http://localhost:3000/";
      expect(getTrustedAppOrigin()).toBe("http://localhost:3000");
    });

    it.each([
      ["not-a-url", "must be a valid absolute URL"],
      ["ftp://example.com", "protocol must be http or https"],
      ["https://user:pass@example.com", "without credentials"],
      ["https://example.com/app", "without credentials, path, query, or hash"],
      ["https://example.com?query=1", "without credentials, path, query, or hash"],
      ["https://example.com#hash", "without credentials, path, query, or hash"],
    ])("rejects invalid APP_ORIGIN '%s'", (value) => {
      process.env.APP_ORIGIN = value;
      expect(() => getTrustedAppOrigin()).toThrow(AppOriginConfigurationError);
    });
  });

  describe("Cookie Options & Prefix", () => {
    it("returns fms_csrf in development and test", () => {
      process.env.NODE_ENV = "test";
      expect(getCsrfCookieName()).toBe(CSRF_COOKIE_BASE_NAME);

      process.env.NODE_ENV = "development";
      expect(getCsrfCookieName()).toBe("fms_csrf");
    });

    it("returns __Host-fms_csrf in production", () => {
      process.env.NODE_ENV = "production";
      expect(getCsrfCookieName()).toBe(`${CSRF_COOKIE_HOST_PREFIX}${CSRF_COOKIE_BASE_NAME}`);
      const opts = getCsrfCookieOptions();
      expect(opts.secure).toBe(true);
      expect(opts.path).toBe("/");
    });

    it("returns correct CSRF cookie options (httpOnly false, sameSite lax, path /)", () => {
      const opts = getCsrfCookieOptions();
      expect(opts.httpOnly).toBe(false);
      expect(opts.sameSite).toBe("lax");
      expect(opts.path).toBe("/");
      expect(opts.maxAge).toBe(86400);
      expect(opts.secure).toBe(process.env.NODE_ENV === "production");
    });
  });

  describe("timingSafeStringEqual", () => {
    it("returns true for identical strings", () => {
      expect(timingSafeStringEqual("hello-world", "hello-world")).toBe(true);
      expect(timingSafeStringEqual("", "")).toBe(true);
    });

    it("returns false for different strings of same length", () => {
      expect(timingSafeStringEqual("hello-world-1", "hello-world-2")).toBe(false);
    });

    it("returns false for strings of different length", () => {
      expect(timingSafeStringEqual("hello", "hello-longer")).toBe(false);
      expect(timingSafeStringEqual("a", "")).toBe(false);
    });
  });

  describe("Token Generation and Validation", () => {
    it("generates a token with three dot-separated parts (timestamp, 64-hex nonce, 64-hex hmac)", () => {
      const token = generateCsrfToken();
      const parts = token.split(".");
      expect(parts.length).toBe(3);
      expect(/^\d+$/.test(parts[0])).toBe(true);
      expect(/^[0-9a-f]{64}$/i.test(parts[1])).toBe(true);
      expect(/^[0-9a-f]{64}$/i.test(parts[2])).toBe(true);
    });

    it("accepts a newly generated valid token", () => {
      const token = generateCsrfToken();
      expect(validateCsrfToken(token)).toBe(true);
    });

    it("rejects token with tampered signature", () => {
      const token = generateCsrfToken();
      const parts = token.split(".");
      const badSig = "0".repeat(64);
      expect(validateCsrfToken(`${parts[0]}.${parts[1]}.${badSig}`)).toBe(false);
    });

    it("rejects token with tampered nonce", () => {
      const token = generateCsrfToken();
      const parts = token.split(".");
      const badNonce = "f".repeat(64);
      expect(validateCsrfToken(`${parts[0]}.${badNonce}.${parts[2]}`)).toBe(false);
    });

    it("rejects token with tampered timestamp", () => {
      const token = generateCsrfToken();
      const parts = token.split(".");
      const alteredTime = (Number(parts[0]) - 5000).toString();
      expect(validateCsrfToken(`${alteredTime}.${parts[1]}.${parts[2]}`)).toBe(false);
    });

    it("rejects expired token (older than 24 hours)", () => {
      const pastTime = Date.now() - CSRF_TOKEN_TTL_MS - 1000;
      const token = generateCsrfToken(pastTime);
      expect(validateCsrfToken(token)).toBe(false);
    });

    it("rejects token with timestamp in the future beyond clock skew tolerance", () => {
      const futureTime = Date.now() + CLOCK_SKEW_TOLERANCE_MS + 5000;
      const token = generateCsrfToken(futureTime);
      expect(validateCsrfToken(token)).toBe(false);
    });

    it.each([
      "",
      null,
      undefined,
      "not-a-token",
      "a.b",
      "a.b.c.d",
      "non-digits.nonce.signature",
      "123.shortnonce.sig",
      "123." + "a".repeat(64) + ".shortsig",
    ])("rejects malformed token: %s", (malformed) => {
      expect(validateCsrfToken(malformed)).toBe(false);
    });
  });

  describe("Request Origin & Sec-Fetch-Site Validation", () => {
    const origin = "http://localhost:3000";

    function mockRequest(init = {}) {
      return new Request(init.url ?? `${origin}/api/sample`, {
        method: init.method ?? "POST",
        headers: init.headers ?? {},
      });
    }

    it("accepts exact same-origin match", () => {
      const req = mockRequest({ headers: { origin } });
      expect(validateRequestOrigin(req, true)).toBe(true);
    });

    it("rejects cross-origin request", () => {
      const req = mockRequest({ headers: { origin: "http://attacker.example" } });
      expect(validateRequestOrigin(req, true)).toBe(false);
    });

    it("rejects subdomain/prefix spoofed origin", () => {
      expect(validateRequestOrigin(mockRequest({ headers: { origin: "http://localhost:3000.evil.com" } }), true)).toBe(false);
      expect(validateRequestOrigin(mockRequest({ headers: { origin: "http://evil-localhost:3000" } }), true)).toBe(false);
      expect(validateRequestOrigin(mockRequest({ headers: { origin: "http://localhost:3001" } }), true)).toBe(false);
    });

    it("rejects origin: null", () => {
      const req = mockRequest({ headers: { origin: "null" } });
      expect(validateRequestOrigin(req, true)).toBe(false);
    });

    it("rejects Sec-Fetch-Site: cross-site regardless of origin header", () => {
      const req = mockRequest({ headers: { origin, "sec-fetch-site": "cross-site" } });
      expect(validateRequestOrigin(req, true)).toBe(false);
    });

    it("accepts missing Origin if Referer is exact same-origin", () => {
      const req = mockRequest({ headers: { referer: `${origin}/dashboard` } });
      expect(validateRequestOrigin(req, true)).toBe(true);
    });

    it("rejects missing Origin if Referer is cross-origin", () => {
      const req = mockRequest({ headers: { referer: "http://attacker.example/phish" } });
      expect(validateRequestOrigin(req, true)).toBe(false);
    });

    it("rejects missing Origin if Referer is malformed URL", () => {
      const req = mockRequest({ headers: { referer: "not-a-valid-url" } });
      expect(validateRequestOrigin(req, true)).toBe(false);
    });

    it("rejects missing Origin and Referer on state-changing request", () => {
      const req = mockRequest({ method: "POST", headers: {} });
      expect(validateRequestOrigin(req, true)).toBe(false);
    });

    it("accepts missing Origin and Referer on safe (GET) request", () => {
      const req = mockRequest({ method: "GET", headers: {} });
      expect(validateRequestOrigin(req, false)).toBe(true);
    });

    it("accepts missing Sec-Fetch-Site when Origin matches", () => {
      const req = mockRequest({ headers: { origin } });
      expect(validateRequestOrigin(req, true)).toBe(true);
    });

    describe("with configured APP_ORIGIN", () => {
      const trustedOrigin = "https://fms.example.com";

      beforeEach(() => {
        process.env.APP_ORIGIN = trustedOrigin;
      });

      it("accepts request matching trusted APP_ORIGIN", () => {
        const req = new Request(`${trustedOrigin}/api/sample`, {
          method: "POST",
          headers: { origin: trustedOrigin, host: "fms.example.com" },
        });
        expect(validateRequestOrigin(req, true)).toBe(true);
      });

      it("rejects Host header spoofing (Host !== trusted APP_ORIGIN host)", () => {
        const req = new Request(`${trustedOrigin}/api/sample`, {
          method: "POST",
          headers: {
            origin: "https://evil.com",
            host: "evil.com",
          },
        });
        expect(validateRequestOrigin(req, true)).toBe(false);
      });

      it("does not trust X-Forwarded-Host to override trusted origin", () => {
        const req = new Request(`${trustedOrigin}/api/sample`, {
          method: "POST",
          headers: {
            origin: "https://evil.com",
            host: "fms.example.com",
            "x-forwarded-host": "evil.com",
          },
        });
        expect(validateRequestOrigin(req, true)).toBe(false);
      });

      it("rejects request when APP_ORIGIN is malformed", () => {
        process.env.APP_ORIGIN = "malformed-url";
        const req = new Request("http://localhost:3000/api/sample", {
          method: "POST",
          headers: { origin: "http://localhost:3000" },
        });
        expect(validateRequestOrigin(req, true)).toBe(false);
      });

      it("rejects request in production when APP_ORIGIN is missing", () => {
        process.env.NODE_ENV = "production";
        delete process.env.APP_ORIGIN;
        const req = new Request("https://fms.example.com/api/sample", {
          method: "POST",
          headers: { origin: "https://fms.example.com" },
        });
        expect(validateRequestOrigin(req, true)).toBe(false);
      });
    });
  });

  describe("verifyCsrfProtection", () => {
    const origin = "http://localhost:3000";

    function makeRequest(method, headers = {}) {
      return new Request(`${origin}/api/action`, {
        method,
        headers,
      });
    }

    it("allows GET requests without CSRF token", () => {
      const req = makeRequest("GET", { origin });
      const result = verifyCsrfProtection(req);
      expect(result.valid).toBe(true);
    });

    it("rejects POST request without CSRF cookie", () => {
      const token = generateCsrfToken();
      const req = makeRequest("POST", {
        origin,
        [CSRF_HEADER_NAME]: token,
      });
      const result = verifyCsrfProtection(req);
      expect(result.valid).toBe(false);
      expect(result.status).toBe(403);
      expect(result.error).toBe("Permintaan tidak valid.");
    });

    it("rejects POST request without X-CSRF-Token header", () => {
      const token = generateCsrfToken();
      const req = makeRequest("POST", {
        origin,
        cookie: `${CSRF_COOKIE_NAME}=${token}`,
      });
      const result = verifyCsrfProtection(req);
      expect(result.valid).toBe(false);
      expect(result.status).toBe(403);
    });

    it("rejects POST request when cookie token and header token differ", () => {
      const tokenA = generateCsrfToken();
      const tokenB = generateCsrfToken();
      const req = makeRequest("POST", {
        origin,
        cookie: `${CSRF_COOKIE_NAME}=${tokenA}`,
        [CSRF_HEADER_NAME]: tokenB,
      });
      const result = verifyCsrfProtection(req);
      expect(result.valid).toBe(false);
      expect(result.status).toBe(403);
    });

    it("rejects POST request when token signature is invalid", () => {
      const token = generateCsrfToken();
      const parts = token.split(".");
      const forgedToken = `${parts[0]}.${parts[1]}.${"1".repeat(64)}`;
      const req = makeRequest("POST", {
        origin,
        cookie: `${CSRF_COOKIE_NAME}=${forgedToken}`,
        [CSRF_HEADER_NAME]: forgedToken,
      });
      const result = verifyCsrfProtection(req);
      expect(result.valid).toBe(false);
      expect(result.status).toBe(403);
    });

    it("accepts valid POST request with same-origin and matching signed token", () => {
      const token = generateCsrfToken();
      const req = makeRequest("POST", {
        origin,
        cookie: `${CSRF_COOKIE_NAME}=${token}`,
        [CSRF_HEADER_NAME]: token,
      });
      const result = verifyCsrfProtection(req);
      expect(result.valid).toBe(true);
    });

    it("accepts valid request using __Host-fms_csrf cookie prefix", () => {
      process.env.NODE_ENV = "production";
      process.env.APP_ORIGIN = origin;
      const token = generateCsrfToken();
      const req = makeRequest("POST", {
        origin,
        host: "localhost:3000",
        cookie: `__Host-fms_csrf=${token}`,
        [CSRF_HEADER_NAME]: token,
      });
      const result = verifyCsrfProtection(req);
      expect(result.valid).toBe(true);
    });

    it("accepts valid request using legacy fms_csrf cookie fallback in production", () => {
      process.env.NODE_ENV = "production";
      process.env.APP_ORIGIN = origin;
      const token = generateCsrfToken();
      const req = makeRequest("POST", {
        origin,
        host: "localhost:3000",
        cookie: `fms_csrf=${token}`,
        [CSRF_HEADER_NAME]: token,
      });
      const result = verifyCsrfProtection(req);
      expect(result.valid).toBe(true);
    });

    it("accepts valid PATCH and DELETE requests with same-origin and matching token", () => {
      const token = generateCsrfToken();
      for (const method of ["PATCH", "DELETE", "PUT"]) {
        const req = makeRequest(method, {
          origin,
          cookie: `${CSRF_COOKIE_NAME}=${token}`,
          [CSRF_HEADER_NAME]: token,
        });
        const result = verifyCsrfProtection(req);
        expect(result.valid).toBe(true);
      }
    });

    it("rejects request if origin check fails even if token is valid", () => {
      const token = generateCsrfToken();
      const req = makeRequest("POST", {
        origin: "http://attacker.example",
        cookie: `${CSRF_COOKIE_NAME}=${token}`,
        [CSRF_HEADER_NAME]: token,
      });
      const result = verifyCsrfProtection(req);
      expect(result.valid).toBe(false);
      expect(result.status).toBe(403);
    });
  });
});
