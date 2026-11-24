import { NextRequest, NextResponse } from "next/server";
import { backendUrl, BackendConfigurationError } from "@/lib/auth/backend";
import type { UserIdentity } from "@/lib/auth/session";
import { verifyCsrfProtection } from "@/lib/security/csrf";

const MAX_NAME_LENGTH = 100;
const MAX_EMAIL_LENGTH = 255;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

type RegisterResponse = { user: UserIdentity };

function parseRegisterResponse(value: unknown): RegisterResponse | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (!data.user || typeof data.user !== "object" || Array.isArray(data.user)) return null;
  const user = data.user as Record<string, unknown>;
  if (
    typeof user.id !== "string" || !user.id ||
    typeof user.name !== "string" || !user.name ||
    typeof user.email !== "string" || !user.email
  ) return null;
  return { user: { id: user.id, name: user.name, email: user.email } };
}

function failure(status: number, error: string) {
  return NextResponse.json({ error }, { status });
}

function isValidEmail(value: string) {
  return value.length <= MAX_EMAIL_LENGTH && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export async function POST(request: NextRequest) {
  const csrf = verifyCsrfProtection(request);
  if (!csrf.valid) return failure(csrf.status, csrf.error);

  let body: unknown;
  try { body = await request.json(); }
  catch { return failure(400, "Input tidak valid."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return failure(400, "Input tidak valid.");

  const input = body as Record<string, unknown>;
  if (
    typeof input.name !== "string" || !input.name.trim() || input.name.length > MAX_NAME_LENGTH ||
    typeof input.email !== "string" || !isValidEmail(input.email) ||
    typeof input.password !== "string" || input.password.length < MIN_PASSWORD_LENGTH || input.password.length > MAX_PASSWORD_LENGTH
  ) return failure(400, "Data registrasi tidak valid.");

  let url: URL;
  try { url = backendUrl("auth/register"); }
  catch (error) {
    if (error instanceof BackendConfigurationError) return failure(503, "Layanan registrasi tidak tersedia.");
    return failure(503, "Layanan registrasi tidak tersedia.");
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ name: input.name, email: input.email, password: input.password }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return failure(503, "Layanan registrasi tidak tersedia.");
  }

  if (response.status === 409) return failure(409, "Email sudah terdaftar.");
  if (response.status === 400 || response.status === 422) return failure(response.status, "Data registrasi tidak valid. Periksa kembali nama, email, dan password.");
  if (response.status === 429) return failure(429, "Terlalu banyak permintaan registrasi. Coba kembali beberapa saat lagi.");
  if (!response.ok) return failure(response.status === 503 ? 503 : 502, "Registrasi tidak dapat diproses saat ini.");

  let result: RegisterResponse | null;
  try { result = parseRegisterResponse(await response.json()); }
  catch { result = null; }
  if (!result) return failure(502, "Registrasi tidak dapat diproses.");

  return NextResponse.json(result, { status: 201 });
}
