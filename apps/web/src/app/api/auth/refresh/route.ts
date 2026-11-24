import { NextRequest, NextResponse } from "next/server";
import { backendUrl, BackendConfigurationError } from "@/lib/auth/backend";
import { getAuthSession, SessionConfigurationError } from "@/lib/auth/session";
import { verifyCsrfProtection } from "@/lib/security/csrf";

type RefreshResponse = {
  accessToken: string;
  refreshToken: string;
  tokenType: "Bearer";
  expiresIn: 900;
};

function parseRefreshResponse(value: unknown): RefreshResponse | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (
    typeof data.accessToken !== "string" || !data.accessToken ||
    typeof data.refreshToken !== "string" || !data.refreshToken ||
    data.tokenType !== "Bearer" || data.expiresIn !== 900
  ) return null;
  return {
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    tokenType: "Bearer",
    expiresIn: 900,
  };
}

function failure(status: number, error: string) {
  return NextResponse.json({ error }, { status });
}

export async function POST(request: NextRequest) {
  const csrf = verifyCsrfProtection(request);
  if (!csrf.valid) return failure(csrf.status, csrf.error);

  let session;
  try { session = await getAuthSession(); }
  catch (error) {
    if (error instanceof SessionConfigurationError) return failure(503, "Layanan autentikasi tidak tersedia.");
    return failure(503, "Layanan autentikasi tidak tersedia.");
  }

  if (!session.refreshToken) {
    session.destroy();
    return failure(401, "Sesi tidak valid.");
  }

  let url: URL;
  try { url = backendUrl("auth/refresh"); }
  catch (error) {
    if (error instanceof BackendConfigurationError) return failure(503, "Layanan autentikasi tidak tersedia.");
    return failure(503, "Layanan autentikasi tidak tersedia.");
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ refreshToken: session.refreshToken }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return failure(503, "Layanan autentikasi tidak tersedia.");
  }

  if (response.status === 401) {
    session.destroy();
    return failure(401, "Sesi tidak valid. Silakan login kembali.");
  }
  if (response.status === 400 || response.status === 422) return failure(response.status, "Permintaan pembaruan sesi tidak valid.");
  if (response.status === 429) return failure(429, "Terlalu banyak permintaan. Coba perbarui sesi kembali sebentar lagi.");
  if (!response.ok) return failure(response.status === 503 ? 503 : 502, "Sesi tidak dapat diperbarui saat ini.");

  let result: RefreshResponse | null;
  try { result = parseRefreshResponse(await response.json()); }
  catch { result = null; }
  if (!result) {
    session.destroy();
    return failure(502, "Sesi tidak dapat diperbarui.");
  }

  session.accessToken = result.accessToken;
  session.refreshToken = result.refreshToken;
  try { await session.save(); }
  catch {
    session.destroy();
    return failure(503, "Layanan autentikasi tidak tersedia.");
  }

  return NextResponse.json({ refreshed: true });
}
