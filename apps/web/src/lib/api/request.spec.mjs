import { apiRequest } from "./request.ts";

describe("apiRequest", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("parses JSON and defaults to no-store", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ value: 1 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(apiRequest("http://localhost:3001", "/sample")).resolves.toEqual({ value: 1 });
    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:3001/sample");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: "no-store", method: "GET" });
  });

  it("returns undefined for an empty response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await expect(apiRequest("http://localhost:3001", "/empty")).resolves.toBeUndefined();
  });

  it("returns non-JSON text and rejects malformed successful JSON", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("ready"))
      .mockResolvedValueOnce(new Response("{", { headers: { "content-type": "application/json" } })));
    await expect(apiRequest("http://localhost:3001", "/text")).resolves.toBe("ready");
    await expect(apiRequest("http://localhost:3001", "/invalid-json")).rejects.toMatchObject({ kind: "invalid-json" });
  });

  it("preserves validation status and returns only normalized safe error details", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ statusCode: 400, message: ["email must be an email"], error: "Bad Request" }, 400)));
    await expect(apiRequest("http://localhost:3001", "/invalid")).rejects.toMatchObject({
      kind: "validation", status: 400, message: "email must be an email",
      details: { error: "email must be an email" },
    });
  });

  it.each([
    [401, "unauthorized"], [403, "forbidden"], [404, "not-found"], [409, "conflict"],
    [422, "validation"], [429, "rate-limited"], [500, "server"], [502, "unavailable"], [503, "unavailable"],
  ])(
    "maps status %i to %s",
    async (status, kind) => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ statusCode: status, message: "Backend error" }, status)));
      await expect(apiRequest("http://localhost:3001", "/failure")).rejects.toMatchObject({ kind, status });
    },
  );

  it("wraps network failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(apiRequest("http://localhost:3001", "/offline")).rejects.toMatchObject({
      kind: "network", message: "Tidak dapat terhubung ke layanan. Periksa koneksi lalu coba lagi.", details: undefined,
    });
  });

  it("does not expose non-JSON error pages or malformed error bodies", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response("<html>stack trace secret</html>", { status: 500 }))
      .mockResolvedValueOnce(new Response('{"message":"Prisma error: internal path"}', { status: 500, headers: { "content-type": "application/json" } })));
    await expect(apiRequest("http://localhost:3001", "/html-error")).rejects.toMatchObject({
      kind: "server", status: 500, message: "Terjadi gangguan pada server.", details: { error: "Terjadi gangguan pada server." },
    });
    await expect(apiRequest("http://localhost:3001", "/unsafe-json-error")).rejects.toMatchObject({
      kind: "server", status: 500, message: "Terjadi gangguan pada server.",
    });
  });

  it("rejects absolute paths that could send requests outside the API origin", async () => {
    await expect(apiRequest("http://localhost:3001", "https://example.com/collect"))
      .rejects.toThrow("Path API harus berupa path relatif");
  });

  it("serializes a JSON request with custom headers and query parameters", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    await apiRequest("http://localhost:3001/api", "households", {
      method: "POST", body: { name: "Home" },
      headers: { Authorization: "Bearer explicit", "X-Trace": "trace-1" },
      query: { page: 2, active: true, omitted: undefined, tag: ["a", "b"] },
    });
    const [url, init] = fetchMock.mock.calls[0];
    const requestUrl = new URL(url);
    const headers = new Headers(init.headers);
    expect(requestUrl.pathname).toBe("/api/households");
    expect(requestUrl.searchParams.getAll("tag")).toEqual(["a", "b"]);
    expect(requestUrl.searchParams.get("page")).toBe("2");
    expect(headers.get("Authorization")).toBe("Bearer explicit");
    expect(headers.get("X-Trace")).toBe("trace-1");
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(init.body).toBe(JSON.stringify({ name: "Home" }));
  });
});

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}
