import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backendUrl } from "@/lib/auth/backend";
import { refreshAuthSession } from "@/lib/auth/refresh-session";
import { getAuthSession } from "@/lib/auth/session";
import { verifyCsrfProtection } from "@/lib/security/csrf";
import { GET, POST } from "./route.ts";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/backend", () => ({ backendUrl: vi.fn() }));
vi.mock("@/lib/auth/refresh-session", () => ({ refreshAuthSession: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  getAuthSession: vi.fn(),
  SessionConfigurationError: class SessionConfigurationError extends Error {},
}));
vi.mock("@/lib/security/csrf", () => ({ verifyCsrfProtection: vi.fn() }));

const oldAccessToken = "synthetic-old-access-token";
const newAccessToken = "synthetic-new-access-token";
const browserAccessToken = "synthetic-browser-access-token";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function makeRequest({
  method = "GET",
  path = "households",
  search = "",
  body,
  headers,
} = {}) {
  return new NextRequest(
    `http://localhost:3000/api/proxy/${path}${search}`,
    {
      method,
      ...(body === undefined ? {} : { body }),
      ...(headers === undefined ? {} : { headers }),
    },
  );
}

function contextFor(...path) {
  return { params: Promise.resolve({ path }) };
}

function headersOf(init) {
  return new Headers(init?.headers);
}

describe("proxy route token refresh", () => {
  let session;
  let fetchMock;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(backendUrl).mockImplementation(
      (path) => new URL(path, "http://backend.test/"),
    );
    vi.mocked(verifyCsrfProtection).mockReturnValue({ valid: true });

    session = {
      accessToken: oldAccessToken,
      refreshToken: "synthetic-refresh-token",
      save: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn(),
    };
    vi.mocked(getAuthSession).mockResolvedValue(session);
    vi.mocked(refreshAuthSession).mockImplementation(async (target) => {
      target.accessToken = newAccessToken;
      return { ok: true };
    });

    fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: true }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("returns the first response without refreshing on success", async () => {
    const response = await GET(makeRequest(), contextFor("households"));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ data: true });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(refreshAuthSession).not.toHaveBeenCalled();
    expect(headersOf(fetchMock.mock.calls[0][1]).get("Authorization")).toBe(
      `Bearer ${oldAccessToken}`,
    );
  });

  it("refreshes and retries once with the rotated access token", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse({ data: "retried" }));

    const response = await GET(makeRequest(), contextFor("households"));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ data: "retried" });
    expect(refreshAuthSession).toHaveBeenCalledOnce();
    expect(refreshAuthSession).toHaveBeenCalledWith(session);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(headersOf(fetchMock.mock.calls[0][1]).get("Authorization")).toBe(
      `Bearer ${oldAccessToken}`,
    );
    expect(headersOf(fetchMock.mock.calls[1][1]).get("Authorization")).toBe(
      `Bearer ${newAccessToken}`,
    );
  });

  it("does not refresh a second time when the retry also returns 401", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401));

    const response = await GET(makeRequest(), contextFor("households"));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      error: "Sesi tidak valid atau telah berakhir. Silakan login kembali.",
    });
    expect(refreshAuthSession).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns the helper status and message when refresh is rejected with 401", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ message: "Unauthorized" }, 401),
    );
    vi.mocked(refreshAuthSession).mockResolvedValue({
      ok: false,
      status: 401,
      message: "Sesi tidak valid. Silakan login kembali.",
    });

    const response = await GET(makeRequest(), contextFor("households"));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      error: "Sesi tidak valid. Silakan login kembali.",
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("returns the helper status and message when refresh is unavailable (503 or network error)", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ message: "Unauthorized" }, 401),
    );
    vi.mocked(refreshAuthSession).mockResolvedValue({
      ok: false,
      status: 503,
      message: "Layanan autentikasi tidak tersedia.",
    });

    const response = await GET(makeRequest(), contextFor("households"));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: "Layanan autentikasi tidak tersedia.",
    });
    expect(refreshAuthSession).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("does not refresh on 403", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: "Forbidden" }, 403));

    const response = await GET(makeRequest(), contextFor("households"));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: "Anda tidak memiliki izin untuk melakukan tindakan ini.",
    });
    expect(refreshAuthSession).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([
    [400, 400],
    [404, 404],
    [409, 409],
    [422, 422],
    [429, 429],
    [500, 502],
    [502, 502],
    [503, 503],
    [504, 502],
  ])(
    "does not refresh on HTTP %i and maps it to %i",
    async (backendStatus, expectedStatus) => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ message: "failure" }, backendStatus),
      );

      const response = await GET(makeRequest(), contextFor("households"));

      expect(response.status).toBe(expectedStatus);
      expect(refreshAuthSession).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledOnce();
    },
  );

  it("replays the method, query, relevant headers, and body on retry", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse({ data: true }));

    const request = makeRequest({
      method: "POST",
      search: "?page=2",
      body: JSON.stringify({ name: "Home" }),
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        authorization: `Bearer ${browserAccessToken}`,
      },
    });

    const response = await POST(request, contextFor("households"));

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    for (const [url, init] of fetchMock.mock.calls) {
      const parsed = new URL(url);
      expect(parsed.origin).toBe("http://backend.test");
      expect(parsed.pathname).toBe("/households");
      expect(parsed.searchParams.get("page")).toBe("2");
      expect(init.method).toBe("POST");
      expect(new TextDecoder().decode(init.body)).toBe(
        JSON.stringify({ name: "Home" }),
      );
      expect(init.cache).toBe("no-store");
      expect(init.redirect).toBe("error");
      expect(init.signal).toBeInstanceOf(AbortSignal);

      const headers = headersOf(init);
      expect(headers.get("Content-Type")).toBe("application/json");
      expect(headers.get("Accept")).toBe("application/json");
    }

    expect(headersOf(fetchMock.mock.calls[0][1]).get("Authorization")).toBe(
      `Bearer ${oldAccessToken}`,
    );
    expect(headersOf(fetchMock.mock.calls[1][1]).get("Authorization")).toBe(
      `Bearer ${newAccessToken}`,
    );
  });

  it("never forwards the browser Authorization header", async () => {
    const request = makeRequest({
      headers: { authorization: `Bearer ${browserAccessToken}` },
    });

    const response = await GET(request, contextFor("households"));

    expect(response.status).toBe(200);
    expect(headersOf(fetchMock.mock.calls[0][1]).get("Authorization")).toBe(
      `Bearer ${oldAccessToken}`,
    );

    for (const [, init] of fetchMock.mock.calls) {
      expect(headersOf(init).get("Authorization")).not.toBe(
        `Bearer ${browserAccessToken}`,
      );
    }
  });

  it("handles a first-attempt network error safely without refreshing", async () => {
    fetchMock.mockRejectedValueOnce(new Error("network down"));

    const response = await GET(makeRequest(), contextFor("households"));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: "Layanan backend tidak tersedia.",
    });
    expect(refreshAuthSession).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("handles a retry network error safely after a refresh", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
      .mockRejectedValueOnce(new Error("network down"));

    const response = await GET(makeRequest(), contextFor("households"));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: "Layanan backend tidak tersedia.",
    });
    expect(refreshAuthSession).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("refreshes concurrent 401 responses independently and retries with rotated tokens", async () => {
    const sessionA = {
      accessToken: oldAccessToken,
      refreshToken: "synthetic-refresh-token",
      save: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn(),
    };
    const sessionB = {
      accessToken: oldAccessToken,
      refreshToken: "synthetic-refresh-token",
      save: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn(),
    };
    vi.mocked(getAuthSession)
      .mockReset()
      .mockResolvedValueOnce(sessionA)
      .mockResolvedValueOnce(sessionB);

    const rotatedRefreshToken = "synthetic-rotated-refresh-token";
    const rotatedAccessTokenA = "synthetic-rotated-access-token-a";
    const rotatedAccessTokenB = "synthetic-rotated-access-token-b";
    const refreshTokensSeen = [];
    let rotation = 0;

    // No in-memory lock is assumed: each proxy request refreshes with the old
    // token and receives the C6 recovery result. The rotated refresh token is
    // shared, while access tokens may differ per request.
    vi.mocked(refreshAuthSession)
      .mockReset()
      .mockImplementation(async (target) => {
        refreshTokensSeen.push(target.refreshToken);
        rotation += 1;
        target.accessToken =
          rotation === 1 ? rotatedAccessTokenA : rotatedAccessTokenB;
        target.refreshToken = rotatedRefreshToken;
        await target.save();
        return { ok: true };
      });

    fetchMock
      .mockReset()
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse({ data: true }))
      .mockResolvedValueOnce(jsonResponse({ data: true }));

    const [first, second] = await Promise.all([
      GET(makeRequest(), contextFor("households")),
      GET(makeRequest(), contextFor("households")),
    ]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    await expect(first.json()).resolves.toEqual({ data: true });
    await expect(second.json()).resolves.toEqual({ data: true });
    expect(refreshAuthSession).toHaveBeenCalledTimes(2);
    expect(refreshTokensSeen).toEqual([
      "synthetic-refresh-token",
      "synthetic-refresh-token",
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(4);

    const authHeaders = fetchMock.mock.calls.map(([, init]) =>
      headersOf(init).get("Authorization"),
    );
    expect(authHeaders[0]).toBe(`Bearer ${oldAccessToken}`);
    expect(authHeaders[1]).toBe(`Bearer ${oldAccessToken}`);
    expect(new Set(authHeaders.slice(2))).toEqual(
      new Set([
        `Bearer ${rotatedAccessTokenA}`,
        `Bearer ${rotatedAccessTokenB}`,
      ]),
    );
    expect(sessionA.refreshToken).toBe(rotatedRefreshToken);
    expect(sessionB.refreshToken).toBe(rotatedRefreshToken);
  });

  it("does not leak tokens from the upstream 401 body", async () => {
    const rotatedRefreshToken = "synthetic-rotated-refresh-token";
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
      .mockResolvedValueOnce(
        jsonResponse(
          {
            message: "Unauthorized",
            accessToken: newAccessToken,
            refreshToken: rotatedRefreshToken,
          },
          401,
        ),
      );

    const response = await GET(makeRequest(), contextFor("households"));
    const text = await response.text();

    expect(response.status).toBe(401);
    expect(text).toBe(
      JSON.stringify({
        error: "Sesi tidak valid atau telah berakhir. Silakan login kembali.",
      }),
    );
    for (const token of [
      oldAccessToken,
      "synthetic-refresh-token",
      newAccessToken,
      rotatedRefreshToken,
    ]) {
      expect(text).not.toContain(token);
    }
  });

  it("does not forward raw upstream error details", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          message: "PrismaClientKnownRequestError at auth.service.ts:42",
          accessToken: newAccessToken,
        },
        500,
      ),
    );

    const response = await GET(makeRequest(), contextFor("households"));
    const text = await response.text();

    expect(response.status).toBe(502);
    expect(text).toBe(
      JSON.stringify({
        error:
          "Layanan backend sementara tidak tersedia. Coba kembali beberapa saat lagi.",
      }),
    );
    expect(text).not.toContain("Prisma");
    expect(text).not.toContain(newAccessToken);
    expect(refreshAuthSession).not.toHaveBeenCalled();
  });
});
