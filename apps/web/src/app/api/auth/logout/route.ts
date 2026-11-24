import { NextRequest, NextResponse } from "next/server";
import { backendUrl, BackendConfigurationError } from "@/lib/auth/backend";
import { getAuthCookieOptions, getAuthSession, SessionConfigurationError } from "@/lib/auth/session";
import { verifyCsrfProtection } from "@/lib/security/csrf";

function logoutResponse(backendRevoked: boolean, status = 200, error?: string) {
  const response = NextResponse.json(
    error ? { loggedOut: true, backendRevoked, error } : { loggedOut: true, backendRevoked },
    { status },
  );
  response.cookies.set("fms_session", "", {
    ...getAuthCookieOptions(),
    maxAge: 0,
    expires: new Date(0),
  });
  return response;
}

export async function POST(request: NextRequest) {
  const csrf = verifyCsrfProtection(request);
  if (!csrf.valid) return NextResponse.json({ error: csrf.error }, { status: csrf.status });

  let session;
  try { session = await getAuthSession(); }
  catch (error) {
    if (error instanceof SessionConfigurationError) {
      return logoutResponse(false, 200, "Logout lokal selesai; revokasi server tidak terkonfirmasi.");
    }
    return logoutResponse(false, 200, "Logout lokal selesai; revokasi server tidak terkonfirmasi.");
  }

  const accessToken = session.accessToken;
  if (!accessToken) {
    session.destroy();
    return logoutResponse(false);
  }

  let url: URL;
  try { url = backendUrl("auth/logout"); }
  catch (error) {
    session.destroy();
    if (error instanceof BackendConfigurationError) {
      return logoutResponse(false, 503, "Logout lokal selesai; revokasi server tidak terkonfirmasi.");
    }
    return logoutResponse(false, 503, "Logout lokal selesai; revokasi server tidak terkonfirmasi.");
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    session.destroy();
    return logoutResponse(false, 503, "Logout lokal selesai; revokasi server tidak terkonfirmasi.");
  }

  if (response.status === 401) {
    session.destroy();
    return logoutResponse(false);
  }

  if (response.status === 429) {
    session.destroy();
    return logoutResponse(false, 429, "Logout lokal selesai; revokasi server tertunda karena terlalu banyak permintaan.");
  }

  if (!response.ok) {
    session.destroy();
    return logoutResponse(false, 503, "Logout lokal selesai; revokasi server tidak terkonfirmasi.");
  }

  let result: unknown;
  try { result = await response.json(); }
  catch {
    session.destroy();
    return logoutResponse(false, 502, "Logout lokal selesai; revokasi server tidak terkonfirmasi.");
  }

  session.destroy();
  if (
    !result || typeof result !== "object" || Array.isArray(result) ||
    (result as Record<string, unknown>).message !== "Logout berhasil"
  ) return logoutResponse(false, 502, "Logout lokal selesai; revokasi server tidak terkonfirmasi.");

  return logoutResponse(true);
}
