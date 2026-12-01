import "server-only";
import { backendUrl } from "./backend";
import type { AuthSession } from "./session";

const REFRESH_TIMEOUT_MS = 10_000;

type RefreshResponse = {
  accessToken: string;
  refreshToken: string;
  tokenType: "Bearer";
  expiresIn: 900;
};

export type RefreshableSession = Partial<
  Pick<AuthSession, "accessToken" | "refreshToken">
> & {
  save(): Promise<void>;
  destroy(): void;
};

export type RefreshSessionResult =
  | { ok: true }
  | { ok: false; status: number; message: string };

function failure(status: number, message: string): RefreshSessionResult {
  return { ok: false, status, message };
}

function destroySessionSafely(session: RefreshableSession) {
  try {
    session.destroy();
  } catch {
    // The Route Handler also expires the cookie explicitly for HTTP 401.
  }
}

function parseRefreshResponse(value: unknown): RefreshResponse | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const data = value as Record<string, unknown>;
  if (
    typeof data.accessToken !== "string" ||
    !data.accessToken ||
    typeof data.refreshToken !== "string" ||
    !data.refreshToken ||
    data.tokenType !== "Bearer" ||
    data.expiresIn !== 900
  ) {
    return null;
  }

  return {
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    tokenType: "Bearer",
    expiresIn: 900,
  };
}

export async function refreshAuthSession(
  session: RefreshableSession,
): Promise<RefreshSessionResult> {
  if (!session.refreshToken) {
    destroySessionSafely(session);
    return failure(401, "Sesi tidak valid.");
  }

  let url: URL;
  try {
    url = backendUrl("auth/refresh");
  } catch {
    return failure(503, "Layanan autentikasi tidak tersedia.");
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ refreshToken: session.refreshToken }),
      cache: "no-store",
      signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
    });
  } catch {
    return failure(503, "Layanan autentikasi tidak tersedia.");
  }

  if (response.status === 401) {
    destroySessionSafely(session);
    return failure(401, "Sesi tidak valid. Silakan login kembali.");
  }
  if (response.status === 400 || response.status === 422) {
    return failure(response.status, "Permintaan pembaruan sesi tidak valid.");
  }
  if (response.status === 429) {
    return failure(
      429,
      "Terlalu banyak permintaan. Coba perbarui sesi kembali sebentar lagi.",
    );
  }
  if (!response.ok) {
    return failure(
      response.status === 503 ? 503 : 502,
      "Sesi tidak dapat diperbarui saat ini.",
    );
  }

  let result: RefreshResponse | null;
  try {
    result = parseRefreshResponse(await response.json());
  } catch {
    result = null;
  }

  // The backend may already have rotated the token. Keep the old cookie:
  // C6 recovery can return the same rotated token on the next attempt.
  if (!result) {
    return failure(502, "Sesi tidak dapat diperbarui.");
  }

  session.accessToken = result.accessToken;
  session.refreshToken = result.refreshToken;

  try {
    await session.save();
  } catch {
    // Do not destroy: the browser may still hold the previous recoverable token.
    return failure(503, "Layanan autentikasi tidak tersedia.");
  }

  return { ok: true };
}