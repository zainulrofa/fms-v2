import { NextRequest, NextResponse } from "next/server";
import { backendUrl, BackendConfigurationError } from "@/lib/auth/backend";
import { getAuthSession, SessionConfigurationError, type UserIdentity } from "@/lib/auth/session";
import { verifyCsrfProtection } from "@/lib/security/csrf";

const MAX_EMAIL_LENGTH = 254;
const MAX_PASSWORD_LENGTH = 1024;

type LoginResponse = {
  accessToken: string;
  refreshToken: string;
  tokenType: "Bearer";
  expiresIn: 900;
  user: UserIdentity;
};

function parseLoginResponse(value: unknown): LoginResponse | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (typeof data.accessToken !== "string" || !data.accessToken || typeof data.refreshToken !== "string" || !data.refreshToken || data.tokenType !== "Bearer" || data.expiresIn !== 900 || !data.user || typeof data.user !== "object" || Array.isArray(data.user)) return null;
  const user = data.user as Record<string, unknown>;
  if (typeof user.id !== "string" || !user.id || typeof user.name !== "string" || !user.name || typeof user.email !== "string" || !user.email) return null;
  return { accessToken: data.accessToken, refreshToken: data.refreshToken, tokenType: "Bearer", expiresIn: 900, user: { id: user.id, name: user.name, email: user.email } };
}

function failure(status: number, error: string) { return NextResponse.json({ error }, { status }); }

export async function POST(request: NextRequest) {
  const csrf = verifyCsrfProtection(request);
  if (!csrf.valid) return failure(csrf.status, csrf.error);
  let body: unknown;
  try { body = await request.json(); } catch { return failure(400, "Input tidak valid."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return failure(400, "Input tidak valid.");
  const input = body as Record<string, unknown>;
  if (typeof input.email !== "string" || !input.email.trim() || input.email.length > MAX_EMAIL_LENGTH || typeof input.password !== "string" || !input.password || input.password.length > MAX_PASSWORD_LENGTH) return failure(400, "Email atau password tidak valid.");

  let url: URL;
  try { url = backendUrl("auth/login"); }
  catch (error) {
    if (error instanceof BackendConfigurationError) return failure(503, "Layanan login tidak tersedia.");
    return failure(503, "Layanan login tidak tersedia.");
  }

  let response: Response;
  try {
    response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ email: input.email, password: input.password }), cache: "no-store", signal: AbortSignal.timeout(10_000) });
  } catch { return failure(503, "Layanan login tidak tersedia."); }
  if (response.status === 401) return failure(401, "Email atau password salah.");
  if (response.status === 400 || response.status === 422) return failure(response.status, "Email atau password tidak valid.");
  if (response.status === 429) return failure(429, "Terlalu banyak percobaan login. Coba kembali beberapa saat lagi.");
  if (!response.ok) return failure(response.status === 503 ? 503 : 502, "Login tidak dapat diproses saat ini.");

  let result: LoginResponse | null;
  try { result = parseLoginResponse(await response.json()); } catch { result = null; }
  if (!result) return failure(502, "Login tidak dapat diproses.");

  let session;
  try { session = await getAuthSession(); }
  catch (error) {
    if (error instanceof SessionConfigurationError) return failure(503, "Layanan login tidak tersedia.");
    return failure(503, "Layanan login tidak tersedia.");
  }
  session.accessToken = result.accessToken;
  session.refreshToken = result.refreshToken;
  session.user = result.user;
  try { await session.save(); }
  catch { return failure(503, "Layanan login tidak tersedia."); }
  return NextResponse.json({ user: result.user });
}
