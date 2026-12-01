import { NextRequest, NextResponse } from "next/server";
import { backendUrl, BackendConfigurationError } from "@/lib/auth/backend";
import { refreshAuthSession } from "@/lib/auth/refresh-session";
import {
  getAuthCookieOptions,
  getAuthSession,
  SessionConfigurationError,
} from "@/lib/auth/session";
import { verifyCsrfProtection } from "@/lib/security/csrf";

function logoutResponse(backendRevoked: boolean, status = 200, error?: string) {
  const response = NextResponse.json(
    error
      ? { loggedOut: true, backendRevoked, error }
      : { loggedOut: true, backendRevoked },
    { status },
  );
  response.cookies.set("fms_session", "", {
    ...getAuthCookieOptions(),
    maxAge: 0,
    expires: new Date(0),
  });
  return response;
}

function destroySessionSafely(session: { destroy(): void }) {
  try {
    session.destroy();
  } catch {
    // logoutResponse() tetap menghapus cookie secara eksplisit.
  }
}

export async function POST(request: NextRequest) {
  const csrf = verifyCsrfProtection(request);
  if (!csrf.valid)
    return NextResponse.json({ error: csrf.error }, { status: csrf.status });

  let session;
  try {
    session = await getAuthSession();
  } catch (error) {
    if (error instanceof SessionConfigurationError) {
      return logoutResponse(
        false,
        200,
        "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
      );
    }
    return logoutResponse(
      false,
      200,
      "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
    );
  }

  const accessToken = session.accessToken;
  if (!accessToken) {
    destroySessionSafely(session);
    return logoutResponse(false);
  }

  let url: URL;
  try {
    url = backendUrl("auth/logout");
  } catch (error) {
    destroySessionSafely(session);
    if (error instanceof BackendConfigurationError) {
      return logoutResponse(
        false,
        503,
        "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
      );
    }
    return logoutResponse(
      false,
      503,
      "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
    );
  }

  const attempt = (token: string) =>
    fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });

  let response: Response;
  try {
    response = await attempt(accessToken);
  } catch {
    destroySessionSafely(session);
    return logoutResponse(
      false,
      503,
      "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
    );
  }

  if (response.status === 401) {
    await response.body?.cancel().catch(() => {});

    let refreshed: Awaited<ReturnType<typeof refreshAuthSession>>;

    try {
      refreshed = await refreshAuthSession(session);
    } catch {
      destroySessionSafely(session);
      return logoutResponse(
        false,
        503,
        "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
      );
    }

    if (!refreshed.ok) {
      destroySessionSafely(session);
      if (refreshed.status === 429) {
        return logoutResponse(
          false,
          429,
          "Logout lokal selesai; revokasi server tertunda karena terlalu banyak permintaan.",
        );
      }
      if (refreshed.status === 401) {
        return logoutResponse(false);
      }
      return logoutResponse(
        false,
        503,
        "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
      );
    }

    const retryToken = session.accessToken;
    if (!retryToken) {
      destroySessionSafely(session);
      return logoutResponse(
        false,
        503,
        "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
      );
    }

    try {
      response = await attempt(retryToken);
    } catch {
      destroySessionSafely(session);
      return logoutResponse(
        false,
        503,
        "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
      );
    }
  }

  if (response.status === 401) {
    destroySessionSafely(session);
    return logoutResponse(false);
  }

  if (response.status === 429) {
    destroySessionSafely(session);
    return logoutResponse(
      false,
      429,
      "Logout lokal selesai; revokasi server tertunda karena terlalu banyak permintaan.",
    );
  }

  if (!response.ok) {
    destroySessionSafely(session);
    return logoutResponse(
      false,
      503,
      "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
    );
  }

  let result: unknown;
  try {
    result = await response.json();
  } catch {
    destroySessionSafely(session);
    return logoutResponse(
      false,
      502,
      "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
    );
  }

  destroySessionSafely(session);
  if (
    !result ||
    typeof result !== "object" ||
    Array.isArray(result) ||
    (result as Record<string, unknown>).message !== "Logout berhasil"
  )
    return logoutResponse(
      false,
      502,
      "Logout lokal selesai; revokasi server tidak terkonfirmasi.",
    );

  return logoutResponse(true);
}
