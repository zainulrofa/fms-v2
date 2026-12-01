import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backendUrl } from "../auth/backend.ts";
import { refreshAuthSession } from "../auth/refresh-session.ts";
import { getAuthSession } from "../auth/session.ts";
import { serverApiRequest } from "./server.ts";

vi.mock("server-only", () => ({}));
vi.mock("../auth/backend.ts", () => ({ backendUrl: vi.fn() }));
vi.mock("../auth/session.ts", () => ({ getAuthSession: vi.fn() }));
vi.mock("../auth/refresh-session.ts", () => ({ refreshAuthSession: vi.fn() }));

const oldAccessToken = "synthetic-old-access-token";
const newAccessToken = "synthetic-new-access-token";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function headersOf(init) {
  return new Headers(init?.headers);
}

describe("serverApiRequest", () => {
  let session;
  let fetchMock;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(backendUrl).mockReturnValue(new URL("http://backend.test/"));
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
    await expect(serverApiRequest("households")).resolves.toEqual({ data: true });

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

    await expect(serverApiRequest("households")).resolves.toEqual({
      data: "retried",
    });

    expect(refreshAuthSession).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(headersOf(fetchMock.mock.calls[0][1]).get("Authorization")).toBe(
      `Bearer ${oldAccessToken}`,
    );
    expect(headersOf(fetchMock.mock.calls[1][1]).get("Authorization")).toBe(
      `Bearer ${newAccessToken}`,
    );
  });

  it.each([
    ["empty", ""],
    ["missing", undefined],
  ])(
    "refreshes and retries once when the access token is %s",
    async (_case, emptyAccessToken) => {
      session.accessToken = emptyAccessToken;
      fetchMock
        .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
        .mockResolvedValueOnce(jsonResponse({ data: "profile" }));

      await expect(serverApiRequest("auth/profile")).resolves.toEqual({
        data: "profile",
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(
        headersOf(fetchMock.mock.calls[0][1]).get("Authorization"),
      ).toBeNull();
      expect(refreshAuthSession).toHaveBeenCalledOnce();
      expect(headersOf(fetchMock.mock.calls[1][1]).get("Authorization")).toBe(
        `Bearer ${newAccessToken}`,
      );
    },
  );

  it("does not refresh a second time when the retry also returns 401", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401));

    await expect(serverApiRequest("households")).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
      kind: "unauthorized",
    });

    expect(refreshAuthSession).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("throws the helper status and safe message when refresh is rejected", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ message: "Unauthorized" }, 401),
    );
    vi.mocked(refreshAuthSession).mockResolvedValue({
      ok: false,
      status: 401,
      message: "Sesi tidak valid. Silakan login kembali.",
    });

    await expect(serverApiRequest("households")).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
      kind: "unauthorized",
      message: "Sesi tidak valid. Silakan login kembali.",
    });

    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("throws the helper status and safe message when refresh is unavailable", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ message: "Unauthorized" }, 401),
    );
    vi.mocked(refreshAuthSession).mockResolvedValue({
      ok: false,
      status: 503,
      message: "Layanan autentikasi tidak tersedia.",
    });

    await expect(serverApiRequest("households")).rejects.toMatchObject({
      name: "ApiError",
      status: 503,
      kind: "unavailable",
      message: "Layanan autentikasi tidak tersedia.",
    });

    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("does not refresh on 403", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: "Forbidden" }, 403));

    await expect(serverApiRequest("households")).rejects.toMatchObject({
      name: "ApiError",
      status: 403,
      kind: "forbidden",
    });

    expect(refreshAuthSession).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([400, 404, 409, 422, 429, 500, 502, 503, 504])(
    "does not refresh on HTTP %i",
    async (status) => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ message: "failure" }, status));

      await expect(serverApiRequest("households")).rejects.toMatchObject({
        name: "ApiError",
        status,
      });

      expect(refreshAuthSession).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledOnce();
    },
  );

  it("replays the original body, query, headers, and options on retry", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse({ data: true }));

    await serverApiRequest("households", {
      method: "POST",
      body: { name: "Home" },
      query: { page: 2 },
      headers: { "X-Trace": "trace-1", Authorization: "Bearer caller-token" },
      cache: "force-cache",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);

    for (const [url, init] of fetchMock.mock.calls) {
      const parsed = new URL(url);
      expect(parsed.origin).toBe("http://backend.test");
      expect(parsed.pathname).toBe("/households");
      expect(parsed.searchParams.get("page")).toBe("2");
      expect(init.method).toBe("POST");
      expect(init.body).toBe(JSON.stringify({ name: "Home" }));
      expect(init.cache).toBe("force-cache");
      expect(init.redirect).toBe("error");
      expect(init.signal).toBeInstanceOf(AbortSignal);

      const headers = headersOf(init);
      expect(headers.get("X-Trace")).toBe("trace-1");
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

  it("maps a non-ApiError backend failure without refreshing", async () => {
    fetchMock.mockRejectedValueOnce(new Error("boom"));

    await expect(serverApiRequest("households")).rejects.toMatchObject({
      name: "ApiError",
      kind: "network",
    });

    expect(refreshAuthSession).not.toHaveBeenCalled();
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

    // No in-memory lock is assumed: each request refreshes with the old token.
    // The helper returns the C6 recovery result, so the rotated refresh token is
    // shared while access tokens differ per request.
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

    const results = await Promise.all([
      serverApiRequest("households"),
      serverApiRequest("households"),
    ]);

    expect(results).toEqual([{ data: true }, { data: true }]);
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

  it("does not expose tokens from backend or retry errors", async () => {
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

    const error = await serverApiRequest("households").catch((caught) => caught);

    expect(error).toMatchObject({
      name: "ApiError",
      status: 401,
      kind: "unauthorized",
    });
    expect(error.message).toBe(
      "Sesi tidak valid atau telah berakhir. Silakan login kembali.",
    );

    const serialized = JSON.stringify({
      message: error.message,
      kind: error.kind,
      status: error.status,
      details: error.details,
    });
    for (const token of [
      oldAccessToken,
      "synthetic-refresh-token",
      newAccessToken,
      rotatedRefreshToken,
    ]) {
      expect(serialized).not.toContain(token);
    }
  });
});
