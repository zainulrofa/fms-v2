import { NextRequest, NextResponse } from "next/server";
import {
  CSRF_COOKIE_BASE_NAME,
  generateCsrfToken,
  getCsrfCookieName,
  getCsrfCookieOptions,
  validateCsrfToken,
  validateRequestOrigin,
} from "@/lib/security/csrf";

export async function GET(request: NextRequest) {
  if (!validateRequestOrigin(request, false)) {
    return NextResponse.json({ error: "Permintaan tidak valid." }, { status: 403 });
  }

  const cookieName = getCsrfCookieName();
  const existingToken =
    request.cookies.get(cookieName)?.value ??
    request.cookies.get(CSRF_COOKIE_BASE_NAME)?.value;

  let token = existingToken;
  if (!token || !validateCsrfToken(token)) {
    try {
      token = generateCsrfToken();
    } catch {
      return NextResponse.json({ error: "Layanan autentikasi tidak tersedia." }, { status: 503 });
    }
  }

  const response = NextResponse.json({ csrfToken: token });
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set(cookieName, token, getCsrfCookieOptions());

  return response;
}
