import { browserApiRequest, browserAuthRequest, fetchCsrfToken, normalizeAuthSubpath } from "./browser.ts";

describe("browser API & auth client", () => {
  afterEach(() => vi.unstubAllGlobals());

  describe("browserApiRequest", () => {
    it("routes same-origin and strips caller-supplied credentials", async () => {
      vi.stubGlobal("window", { location: { origin: "http://localhost:3000" } });
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: true }));
      vi.stubGlobal("fetch", fetchMock);

      await browserApiRequest("/households", {
        method: "POST",
        body: { name: "Home" },
        headers: { Authorization: "Bearer browser-token", "X-Trace": "trace" },
        query: { page: 2 },
      });

      const [url, init] = fetchMock.mock.calls[0];
      expect(new URL(url).origin).toBe("http://localhost:3000");
      expect(new URL(url).pathname).toBe("/api/proxy/households");
      expect(new URL(url).searchParams.get("page")).toBe("2");
      expect(new Headers(init.headers).has("Authorization")).toBe(false);
      expect(new Headers(init.headers).get("X-Trace")).toBe("trace");
      expect(init.credentials).toBe("same-origin");
      expect(init.body).toBe(JSON.stringify({ name: "Home" }));
    });

    it("attaches x-csrf-token header from document.cookie on mutating request", async () => {
      vi.stubGlobal("window", { location: { origin: "http://localhost:3000" } });
      vi.stubGlobal("document", { cookie: "fms_csrf=test-csrf-token-123; other=val" });
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: true }));
      vi.stubGlobal("fetch", fetchMock);

      await browserApiRequest("/households", {
        method: "POST",
        body: { name: "Home" },
      });

      const [, init] = fetchMock.mock.calls[0];
      const headers = new Headers(init.headers);
      expect(headers.get("x-csrf-token")).toBe("test-csrf-token-123");
    });

    it("reads __Host-fms_csrf cookie prefix when present", async () => {
      vi.stubGlobal("window", { location: { origin: "http://localhost:3000" } });
      vi.stubGlobal("document", { cookie: "__Host-fms_csrf=host-prefixed-token; other=val" });
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: true }));
      vi.stubGlobal("fetch", fetchMock);

      await browserApiRequest("/households", {
        method: "POST",
        body: { name: "Home" },
      });

      const [, init] = fetchMock.mock.calls[0];
      const headers = new Headers(init.headers);
      expect(headers.get("x-csrf-token")).toBe("host-prefixed-token");
    });

    it("does not attach x-csrf-token on GET request even if cookie exists", async () => {
      vi.stubGlobal("window", { location: { origin: "http://localhost:3000" } });
      vi.stubGlobal("document", { cookie: "fms_csrf=test-csrf-token-123" });
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: true }));
      vi.stubGlobal("fetch", fetchMock);

      await browserApiRequest("/households", { method: "GET" });

      const [, init] = fetchMock.mock.calls[0];
      const headers = new Headers(init.headers);
      expect(headers.has("x-csrf-token")).toBe(false);
    });

    it("fetches /api/auth/csrf to bootstrap token when cookie is absent in browser", async () => {
      vi.stubGlobal("window", { location: { origin: "http://localhost:3000" } });
      vi.stubGlobal("document", { cookie: "" });

      const fetchMock = vi.fn()
        .mockResolvedValueOnce(jsonResponse({ csrfToken: "bootstrapped-token-456" }))
        .mockResolvedValueOnce(jsonResponse({ success: true }));
      vi.stubGlobal("fetch", fetchMock);

      await browserApiRequest("/households", {
        method: "POST",
        body: { name: "Home" },
      });

      expect(fetchMock.mock.calls.length).toBe(2);
      expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:3000/api/auth/csrf");
      expect(fetchMock.mock.calls[1][0]).toBe("http://localhost:3000/api/proxy/households");
      const headers = new Headers(fetchMock.mock.calls[1][1].headers);
      expect(headers.get("x-csrf-token")).toBe("bootstrapped-token-456");
    });

    it.each(["https://attacker.example", "../auth/profile", "households?next=/auth/profile", "#fragment"])(
      "rejects unsafe browser API path %s",
      (path) => {
        vi.stubGlobal("window", { location: { origin: "http://localhost:3000" } });
        expect(() => browserApiRequest(path)).toThrow(TypeError);
      },
    );
  });

  describe("fetchCsrfToken concurrency singleton", () => {
    it("deduplicates parallel calls into a single in-flight HTTP request", async () => {
      vi.stubGlobal("window", { location: { origin: "http://localhost:3000" } });
      let resolveCall;
      const delayedPromise = new Promise((res) => {
        resolveCall = res;
      });

      const fetchMock = vi.fn().mockImplementation(() => delayedPromise);
      vi.stubGlobal("fetch", fetchMock);

      const p1 = fetchCsrfToken();
      const p2 = fetchCsrfToken();
      const p3 = fetchCsrfToken();

      resolveCall(jsonResponse({ csrfToken: "shared-token" }));
      const [r1, r2, r3] = await Promise.all([p1, p2, p3]);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(r1).toBe("shared-token");
      expect(r2).toBe("shared-token");
      expect(r3).toBe("shared-token");

      // After completion, next call makes a new request
      fetchMock.mockResolvedValueOnce(jsonResponse({ csrfToken: "new-token" }));
      const r4 = await fetchCsrfToken();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(r4).toBe("new-token");
    });

    it("resets singleton on network error so subsequent calls can retry", async () => {
      vi.stubGlobal("window", { location: { origin: "http://localhost:3000" } });
      const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError("network down"));
      vi.stubGlobal("fetch", fetchMock);

      const errResult = await fetchCsrfToken();
      expect(errResult).toBeNull();

      // Subsequent call can retry
      fetchMock.mockResolvedValueOnce(jsonResponse({ csrfToken: "retry-token" }));
      const successResult = await fetchCsrfToken();
      expect(successResult).toBe("retry-token");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe("browserAuthRequest", () => {
    it.each([
      ["login", "login"],
      ["/login", "login"],
      ["/api/auth/login", "login"],
      ["api/auth/login", "login"],
      ["register", "register"],
      ["/api/auth/register", "register"],
      ["refresh", "refresh"],
      ["/api/auth/refresh", "refresh"],
      ["logout", "logout"],
      ["/api/auth/logout", "logout"],
      ["csrf", "csrf"],
    ])("normalizes auth subpath '%s' to '%s'", (input, expected) => {
      expect(normalizeAuthSubpath(input)).toBe(expected);
    });

    it.each([
      "../proxy/households",
      "households",
      "arbitrary",
      "",
      "/",
      "https://attacker.example",
      "login?next=/profile",
      "register#fragment",
    ])("rejects disallowed or unsafe auth path '%s'", (invalidPath) => {
      expect(() => normalizeAuthSubpath(invalidPath)).toThrow(TypeError);
      vi.stubGlobal("window", { location: { origin: "http://localhost:3000" } });
      expect(() => browserAuthRequest(invalidPath)).toThrow(TypeError);
    });

    it("attaches CSRF token on mutating auth requests (e.g. POST login)", async () => {
      vi.stubGlobal("window", { location: { origin: "http://localhost:3000" } });
      vi.stubGlobal("document", { cookie: "fms_csrf=auth-csrf-token" });
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ user: { id: "1" } }));
      vi.stubGlobal("fetch", fetchMock);

      await browserAuthRequest("/login", {
        method: "POST",
        body: { email: "a@b.test", password: "pass" },
        headers: { Authorization: "Bearer leak", "X-Trace": "trace-1" },
      });

      const [url, init] = fetchMock.mock.calls[0];
      expect(new URL(url).origin).toBe("http://localhost:3000");
      expect(new URL(url).pathname).toBe("/api/auth/login");
      expect(new Headers(init.headers).get("x-csrf-token")).toBe("auth-csrf-token");
      expect(new Headers(init.headers).has("Authorization")).toBe(false);
      expect(new Headers(init.headers).get("X-Trace")).toBe("trace-1");
      expect(init.credentials).toBe("same-origin");
    });

    it("does not attach CSRF token on GET csrf", async () => {
      vi.stubGlobal("window", { location: { origin: "http://localhost:3000" } });
      vi.stubGlobal("document", { cookie: "fms_csrf=auth-csrf-token" });
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ csrfToken: "new" }));
      vi.stubGlobal("fetch", fetchMock);

      await browserAuthRequest("/csrf", { method: "GET" });

      const [url, init] = fetchMock.mock.calls[0];
      expect(new URL(url).pathname).toBe("/api/auth/csrf");
      expect(new Headers(init.headers).has("x-csrf-token")).toBe(false);
    });
  });
});

function jsonResponse(body) {
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
}
