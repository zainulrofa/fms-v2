import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backendUrl } from "@/lib/auth/backend";
import { refreshAuthSession } from "@/lib/auth/refresh-session";
import { getAuthSession } from "@/lib/auth/session";
import { verifyCsrfProtection } from "@/lib/security/csrf";
import { POST } from "./route.ts";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/backend", () => ({
  backendUrl: vi.fn(),
  BackendConfigurationError: class BackendConfigurationError extends Error {},
}));
vi.mock("@/lib/auth/refresh-session", () => ({ refreshAuthSession: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  getAuthSession: vi.fn(),
  getAuthCookieOptions: vi.fn(() => ({
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 604800,
  })),
  SessionConfigurationError: class SessionConfigurationError extends Error {},
}));
vi.mock("@/lib/security/csrf", () => ({ verifyCsrfProtection: vi.fn() }));

const oldAccessToken = "synthetic-old-access-token";
const newAccessToken = "synthetic-new-access-token";
const oldRefreshToken = "synthetic-old-refresh-token";
const newRefreshToken = "synthetic-new-refresh-token";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function makeRequest(headers) {
  return new NextRequest("http://localhost:3000/api/auth/logout", {
    method: "POST",
    ...(headers === undefined ? {} : { headers }),
  });
}

function headersOf(init) {
  return new Headers(init?.headers);
}

function expectCookieCleared(response) {
  const setCookie = response.headers.get("set-cookie") ?? "";
  expect(setCookie).toContain("fms_session=");
  expect(setCookie).toContain("Max-Age=0");
}

describe("logout BFF route", () => {
  let session;
  let fetchMock;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(backendUrl).mockReturnValue(
      new URL("http://backend.test/auth/logout"),
    );
    vi.mocked(verifyCsrfProtection).mockReturnValue({ valid: true });

    session = {
      accessToken: oldAccessToken,
      refreshToken: oldRefreshToken,
      save: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn(),
    };
    vi.mocked(getAuthSession).mockResolvedValue(session);
    vi.mocked(refreshAuthSession).mockImplementation(async (target) => {
      target.accessToken = newAccessToken;
      target.refreshToken = newRefreshToken;
      await target.save();
      return { ok: true };
    });

    fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ message: "Logout berhasil" }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("revokes the backend session without refreshing when the token is valid", async () => {
    const response = await POST(makeRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      loggedOut: true,
      backendRevoked: true,
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(headersOf(fetchMock.mock.calls[0][1]).get("Authorization")).toBe(
      `Bearer ${oldAccessToken}`,
    );
    expect(refreshAuthSession).not.toHaveBeenCalled();
    expect(session.destroy).toHaveBeenCalledOnce();
    expectCookieCleared(response);
  });

  it("clears the cookie even when destroying the session throws", async () => {
    session.destroy.mockImplementation(() => {
      throw new Error("Cookie store is read-only");
    });

    const response = await POST(makeRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      loggedOut: true,
      backendRevoked: true,
    });
    expect(session.destroy).toHaveBeenCalledOnce();
    expectCookieCleared(response);
  });

  it("refreshes once after a 401 and retries logout with the new access token", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse({ message: "Logout berhasil" }));

    const response = await POST(makeRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      loggedOut: true,
      backendRevoked: true,
    });
    expect(refreshAuthSession).toHaveBeenCalledOnce();
    expect(refreshAuthSession).toHaveBeenCalledWith(session);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(headersOf(fetchMock.mock.calls[0][1]).get("Authorization")).toBe(
      `Bearer ${oldAccessToken}`,
    );
    expect(headersOf(fetchMock.mock.calls[1][1]).get("Authorization")).toBe(
      `Bearer ${newAccessToken}`,
    );
    expect(session.destroy).toHaveBeenCalledOnce();
    expectCookieCleared(response);
  });

  it("does not refresh a second time when the retry also returns 401", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401));

    const response = await POST(makeRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      loggedOut: true,
      backendRevoked: false,
    });
    expect(refreshAuthSession).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(session.destroy).toHaveBeenCalledOnce();
    expectCookieCleared(response);
  });

  it.each([
    [401, 200, undefined],
    [
      429,
      429,
      "Logout lokal selesai; revokasi server tertunda karena terlalu banyak permintaan.",
    ],
    [400, 503, "Logout lokal selesai; revokasi server tidak terkonfirmasi."],
    [422, 503, "Logout lokal selesai; revokasi server tidak terkonfirmasi."],
    [502, 503, "Logout lokal selesai; revokasi server tidak terkonfirmasi."],
    [503, 503, "Logout lokal selesai; revokasi server tidak terkonfirmasi."],
  ])(
    "completes local logout without retrying when refresh fails with %i",
    async (refreshStatus, expectedStatus, expectedError) => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ message: "Unauthorized" }, 401),
      );
      vi.mocked(refreshAuthSession).mockResolvedValue({
        ok: false,
        status: refreshStatus,
        message: "Pesan aman dari helper.",
      });

      const response = await POST(makeRequest());
      const body = await response.json();

      expect(response.status).toBe(expectedStatus);
      expect(body.loggedOut).toBe(true);
      expect(body.backendRevoked).toBe(false);
      expect(body.error).toBe(expectedError);
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(session.destroy).toHaveBeenCalledOnce();
      expectCookieCleared(response);
    },
  );

  it("does not refresh on backend 429", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ message: "Too many requests" }, 429),
    );

    const response = await POST(makeRequest());

    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toEqual({
      loggedOut: true,
      backendRevoked: false,
      error:
        "Logout lokal selesai; revokasi server tertunda karena terlalu banyak permintaan.",
    });
    expect(refreshAuthSession).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(session.destroy).toHaveBeenCalledOnce();
    expectCookieCleared(response);
  });

  it.each([500, 502, 503, 504])(
    "does not refresh on backend HTTP %i",
    async (status) => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ message: "Backend failure" }, status),
      );

      const response = await POST(makeRequest());

      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({
        loggedOut: true,
        backendRevoked: false,
        error: "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
      });
      expect(refreshAuthSession).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(session.destroy).toHaveBeenCalledOnce();
      expectCookieCleared(response);
    },
  );

  it.each([400, 403, 404, 409, 422])(
    "does not refresh on backend HTTP %i",
    async (status) => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ message: "Backend failure" }, status),
      );

      const response = await POST(makeRequest());

      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toMatchObject({
        loggedOut: true,
        backendRevoked: false,
      });
      expect(refreshAuthSession).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(session.destroy).toHaveBeenCalledOnce();
      expectCookieCleared(response);
    },
  );

  it("handles a first-attempt network error without refreshing", async () => {
    fetchMock.mockRejectedValueOnce(new Error("network down"));

    const response = await POST(makeRequest());

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      loggedOut: true,
      backendRevoked: false,
      error: "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
    });
    expect(refreshAuthSession).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(session.destroy).toHaveBeenCalledOnce();
    expectCookieCleared(response);
  });

  it("handles a retry network error after a successful refresh", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
      .mockRejectedValueOnce(new Error("network down"));

    const response = await POST(makeRequest());

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      loggedOut: true,
      backendRevoked: false,
      error: "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
    });
    expect(refreshAuthSession).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(session.destroy).toHaveBeenCalledOnce();
    expectCookieCleared(response);
  });

  it.each([
    [
      "malformed JSON",
      () =>
        new Response("{", {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    ],
    ["unexpected payload", () => jsonResponse({ message: "ok" })],
    ["non-object payload", () => jsonResponse("ok")],
  ])("completes local logout on a %s", async (_case, makeBackendResponse) => {
    fetchMock.mockResolvedValueOnce(makeBackendResponse());

    const response = await POST(makeRequest());

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({
      loggedOut: true,
      backendRevoked: false,
      error: "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
    });
    expect(refreshAuthSession).not.toHaveBeenCalled();
    expect(session.destroy).toHaveBeenCalledOnce();
    expectCookieCleared(response);
  });

  it("does not leak tokens from the backend response or refresh result", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(
          {
            message: "Unauthorized",
            accessToken: newAccessToken,
            refreshToken: newRefreshToken,
          },
          401,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            message: "Unauthorized",
            accessToken: newAccessToken,
            refreshToken: newRefreshToken,
          },
          401,
        ),
      );

    const response = await POST(makeRequest());
    const text = await response.text();

    expect(response.status).toBe(200);
    for (const token of [
      oldAccessToken,
      newAccessToken,
      oldRefreshToken,
      newRefreshToken,
    ]) {
      expect(text).not.toContain(token);
    }
    expectCookieCleared(response);
  });

  it("clears the local cookie when the session cannot be read", async () => {
    vi.mocked(getAuthSession).mockRejectedValue(
      new Error("session read failed"),
    );

    const response = await POST(makeRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      loggedOut: true,
      backendRevoked: false,
      error: "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(refreshAuthSession).not.toHaveBeenCalled();
    expectCookieCleared(response);
  });

  it("clears the local session without calling the backend when no access token exists", async () => {
    session.accessToken = "";

    const response = await POST(makeRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      loggedOut: true,
      backendRevoked: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(refreshAuthSession).not.toHaveBeenCalled();
    expect(session.destroy).toHaveBeenCalledOnce();
    expectCookieCleared(response);
  });

  it("clears the local session when the backend URL is invalid", async () => {
    vi.mocked(backendUrl).mockImplementation(() => {
      throw new Error("invalid backend url");
    });

    const response = await POST(makeRequest());

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      loggedOut: true,
      backendRevoked: false,
      error: "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(session.destroy).toHaveBeenCalledOnce();
    expectCookieCleared(response);
  });

  it("does not touch the session or backend when CSRF verification fails", async () => {
    vi.mocked(verifyCsrfProtection).mockReturnValue({
      valid: false,
      status: 403,
      error: "Permintaan tidak valid.",
    });

    const response = await POST(makeRequest());

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: "Permintaan tidak valid.",
    });
    expect(getAuthSession).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(refreshAuthSession).not.toHaveBeenCalled();
  });
});
