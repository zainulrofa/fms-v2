import { NextRequest, NextResponse } from "next/server";
import { refreshAuthSession } from "@/lib/auth/refresh-session";
import {
  getAuthCookieOptions,
  getAuthSession,
  SessionConfigurationError,
} from "@/lib/auth/session";
import { verifyCsrfProtection } from "@/lib/security/csrf";

function failure(status: number, error: string) {
  const response = NextResponse.json({ error }, { status });

  if (status === 401) {
    response.cookies.set("fms_session", "", {
      ...getAuthCookieOptions(),
      maxAge: 0,
      expires: new Date(0),
    });
  }

  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function POST(request: NextRequest) {
  const csrf = verifyCsrfProtection(request);
  if (!csrf.valid) return failure(csrf.status, csrf.error);

  let session;
  try {
    session = await getAuthSession();
  } catch (error) {
    if (error instanceof SessionConfigurationError) {
      return failure(503, "Layanan autentikasi tidak tersedia.");
    }
    return failure(503, "Layanan autentikasi tidak tersedia.");
  }

  try {
    const result = await refreshAuthSession(session);
    if (!result.ok) return failure(result.status, result.message);

    const response = NextResponse.json({ refreshed: true });
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    return failure(503, "Layanan autentikasi tidak tersedia.");
  }
}