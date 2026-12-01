import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backendUrl } from "./backend.ts";
import { refreshAuthSession } from "./refresh-session.ts";

vi.mock("server-only", () => ({}));
vi.mock("./backend.ts", () => ({ backendUrl: vi.fn() }));

const oldAccessToken = "synthetic-old-access-token";
const oldRefreshToken = "synthetic-old-refresh-token";
const newAccessToken = "synthetic-new-access-token";
const newRefreshToken = "synthetic-new-refresh-token";

const validPayload = {
  accessToken: newAccessToken,
  refreshToken: newRefreshToken,
  tokenType: "Bearer",
  expiresIn: 900,
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

describe("refreshAuthSession", () => {
  let session;
  let fetchMock;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(backendUrl).mockReturnValue(
      new URL("http://backend.test/auth/refresh"),
    );
    session = {
      accessToken: oldAccessToken,
      refreshToken: oldRefreshToken,
      save: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn(),
    };
    fetchMock = vi.fn().mockResolvedValue(jsonResponse(validPayload));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("refreshes the session and stores the rotated tokens", async () => {
    const result = await refreshAuthSession(session);

    expect(result).toEqual({ ok: true });
    expect(backendUrl).toHaveBeenCalledWith("auth/refresh");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url.toString()).toBe("http://backend.test/auth/refresh");
    expect(init).toMatchObject({
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ refreshToken: oldRefreshToken }),
      cache: "no-store",
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);

    expect(session.accessToken).toBe(newAccessToken);
    expect(session.refreshToken).toBe(newRefreshToken);
    expect(session.save).toHaveBeenCalledOnce();
    expect(session.destroy).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain(newAccessToken);
    expect(JSON.stringify(result)).not.toContain(newRefreshToken);
  });

  it("refreshes two independent sessions concurrently with the same old token", async () => {
    const secondSession = {
      accessToken: oldAccessToken,
      refreshToken: oldRefreshToken,
      save: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn(),
    };
    const accessTokenA = "synthetic-rotated-access-token-a";
    const accessTokenB = "synthetic-rotated-access-token-b";

    // C6 contract: concurrent refreshes with the same old token share one
    // rotation. Both receive the same rotated refresh token, while access tokens
    // may be signed independently per request.
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ ...validPayload, accessToken: accessTokenA }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ ...validPayload, accessToken: accessTokenB }),
      );

    const [first, second] = await Promise.all([
      refreshAuthSession(session),
      refreshAuthSession(secondSession),
    ]);

    expect(first).toEqual({ ok: true });
    expect(second).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    for (const [, init] of fetchMock.mock.calls) {
      expect(init.body).toBe(JSON.stringify({ refreshToken: oldRefreshToken }));
    }

    expect(session.accessToken).toBe(accessTokenA);
    expect(secondSession.accessToken).toBe(accessTokenB);
    expect(session.refreshToken).toBe(newRefreshToken);
    expect(secondSession.refreshToken).toBe(newRefreshToken);
    expect(session.save).toHaveBeenCalledOnce();
    expect(secondSession.save).toHaveBeenCalledOnce();
    expect(session.destroy).not.toHaveBeenCalled();
    expect(secondSession.destroy).not.toHaveBeenCalled();

    const serialized = JSON.stringify([first, second]);
    for (const token of [
      oldAccessToken,
      oldRefreshToken,
      accessTokenA,
      accessTokenB,
      newRefreshToken,
    ]) {
      expect(serialized).not.toContain(token);
    }
  });

  it("destroys the session when the refresh token is missing", async () => {
    session.refreshToken = "";

    const result = await refreshAuthSession(session);

    expect(result).toEqual({
      ok: false,
      status: 401,
      message: "Sesi tidak valid.",
    });
    expect(session.destroy).toHaveBeenCalledOnce();
    expect(session.save).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 503 without destroying the session when the backend URL is invalid", async () => {
    vi.mocked(backendUrl).mockImplementation(() => {
      throw new Error("invalid backend url");
    });

    const result = await refreshAuthSession(session);

    expect(result).toEqual({
      ok: false,
      status: 503,
      message: "Layanan autentikasi tidak tersedia.",
    });
    expect(session.destroy).not.toHaveBeenCalled();
    expect(session.save).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["missing accessToken", { ...validPayload, accessToken: "" }],
    ["missing refreshToken", { ...validPayload, refreshToken: "" }],
    ["wrong tokenType", { ...validPayload, tokenType: "bearer" }],
    ["wrong expiresIn", { ...validPayload, expiresIn: 901 }],
    ["non-object payload", "ok"],
  ])(
    "preserves the old session when the refresh response is invalid (%s)",
    async (_case, payload) => {
      fetchMock.mockResolvedValue(jsonResponse(payload));

      const result = await refreshAuthSession(session);

      expect(result).toEqual({
        ok: false,
        status: 502,
        message: "Sesi tidak dapat diperbarui.",
      });
      expect(session.destroy).not.toHaveBeenCalled();
      expect(session.save).not.toHaveBeenCalled();
    },
  );

  it("preserves the old session for malformed successful JSON", async () => {
    fetchMock.mockResolvedValue(
      new Response("{", {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const result = await refreshAuthSession(session);

    expect(result).toEqual({
      ok: false,
      status: 502,
      message: "Sesi tidak dapat diperbarui.",
    });
    expect(session.destroy).not.toHaveBeenCalled();
    expect(session.save).not.toHaveBeenCalled();
  });

  it("destroys the session when the backend rejects the refresh token", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ message: "Unauthorized" }, 401));

    const result = await refreshAuthSession(session);

    expect(result).toEqual({
      ok: false,
      status: 401,
      message: "Sesi tidak valid. Silakan login kembali.",
    });
    expect(session.destroy).toHaveBeenCalledOnce();
    expect(session.save).not.toHaveBeenCalled();
  });

  it.each([400, 422])(
    "preserves backend validation status %i without destroying the session",
    async (status) => {
      fetchMock.mockResolvedValue(
        jsonResponse({ message: "Validation failed" }, status),
      );

      const result = await refreshAuthSession(session);

      expect(result).toEqual({
        ok: false,
        status,
        message: "Permintaan pembaruan sesi tidak valid.",
      });
      expect(session.destroy).not.toHaveBeenCalled();
      expect(session.save).not.toHaveBeenCalled();
    },
  );

  it("preserves backend 429 without destroying the session", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ message: "Too many" }, 429));

    const result = await refreshAuthSession(session);

    expect(result).toEqual({
      ok: false,
      status: 429,
      message:
        "Terlalu banyak permintaan. Coba perbarui sesi kembali sebentar lagi.",
    });
    expect(session.destroy).not.toHaveBeenCalled();
    expect(session.save).not.toHaveBeenCalled();
  });

  it("maps network failures and timeouts to 503 without destroying the session", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));

    const result = await refreshAuthSession(session);

    expect(result).toEqual({
      ok: false,
      status: 503,
      message: "Layanan autentikasi tidak tersedia.",
    });
    expect(session.destroy).not.toHaveBeenCalled();
    expect(session.save).not.toHaveBeenCalled();
  });

  it.each([
    [500, 502],
    [502, 502],
    [503, 503],
    [504, 502],
  ])(
    "maps backend HTTP %i to safe status %i without destroying the session",
    async (backendStatus, expectedStatus) => {
      fetchMock.mockResolvedValue(
        jsonResponse({ message: "Backend failure" }, backendStatus),
      );

      const result = await refreshAuthSession(session);

      expect(result).toEqual({
        ok: false,
        status: expectedStatus,
        message: "Sesi tidak dapat diperbarui saat ini.",
      });
      expect(session.destroy).not.toHaveBeenCalled();
      expect(session.save).not.toHaveBeenCalled();
    },
  );

  it("preserves the previous cookie when saving the rotated tokens fails", async () => {
    session.save = vi.fn().mockRejectedValue(new Error("save failed"));

    const result = await refreshAuthSession(session);

    expect(result).toEqual({
      ok: false,
      status: 503,
      message: "Layanan autentikasi tidak tersedia.",
    });
    expect(session.destroy).not.toHaveBeenCalled();
    expect(session.accessToken).toBe(newAccessToken);
    expect(session.refreshToken).toBe(newRefreshToken);
    expect(JSON.stringify(result)).not.toContain(newAccessToken);
    expect(JSON.stringify(result)).not.toContain(newRefreshToken);
  });
});
