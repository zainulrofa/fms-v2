import crypto from "node:crypto";
import type { NextRequest } from "next/server";

export const CSRF_COOKIE_BASE_NAME = "fms_csrf";
export const CSRF_COOKIE_HOST_PREFIX = "__Host-";
export const CSRF_COOKIE_NAME = CSRF_COOKIE_BASE_NAME;
export const CSRF_HEADER_NAME = "x-csrf-token";
export const CSRF_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const CLOCK_SKEW_TOLERANCE_MS = 60 * 1000; // 1 minute

export class CsrfConfigurationError extends Error {
  constructor(message = "Invalid CSRF configuration") {
    super(message);
    this.name = "CsrfConfigurationError";
  }
}

export class AppOriginConfigurationError extends Error {
  constructor(message = "Invalid APP_ORIGIN configuration") {
    super(message);
    this.name = "AppOriginConfigurationError";
  }
}

export function getCsrfCookieName(): string {
  return process.env.NODE_ENV === "production"
    ? `${CSRF_COOKIE_HOST_PREFIX}${CSRF_COOKIE_BASE_NAME}`
    : CSRF_COOKIE_BASE_NAME;
}

export function getCsrfCookieOptions() {
  const isProd = process.env.NODE_ENV === "production";
  return {
    httpOnly: false,
    secure: isProd,
    sameSite: "lax" as const,
    path: "/" as const,
    maxAge: 24 * 60 * 60, // 24 hours in seconds
  };
}

export function getTrustedAppOrigin(): string | null {
  const raw = process.env.APP_ORIGIN;
  if (!raw) {
    if (process.env.NODE_ENV === "production") {
      throw new AppOriginConfigurationError("APP_ORIGIN is required in production");
    }
    return null;
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppOriginConfigurationError("APP_ORIGIN must be a valid absolute URL");
  }

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new AppOriginConfigurationError("APP_ORIGIN protocol must be http or https");
  }

  if (url.username || url.password || (url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) {
    throw new AppOriginConfigurationError("APP_ORIGIN must be origin-only without credentials, path, query, or hash");
  }

  return url.origin;
}

export function getCsrfSecret(): Buffer {
  const explicit = process.env.CSRF_SECRET;
  if (explicit) {
    if (Buffer.byteLength(explicit, "utf8") < 32) {
      throw new CsrfConfigurationError("CSRF_SECRET must be at least 32 bytes");
    }
    return Buffer.from(explicit, "utf8");
  }

  const sessionSecret = process.env.SESSION_SECRET;
  if (!sessionSecret || Buffer.byteLength(sessionSecret, "utf8") < 32) {
    throw new CsrfConfigurationError("SESSION_SECRET must be at least 32 bytes");
  }

  return crypto
    .createHmac("sha256", sessionSecret)
    .update("fms-v2-csrf-protection-secret-derivation")
    .digest();
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a).digest();
  const hashB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function generateCsrfToken(timeMs?: number): string {
  const secret = getCsrfSecret();
  const timestamp = (timeMs ?? Date.now()).toString();
  const nonce = crypto.randomBytes(32).toString("hex");
  const payload = `${timestamp}.${nonce}`;
  const signature = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  return `${payload}.${signature}`;
}

export function validateCsrfToken(token: string, currentMs?: number): boolean {
  if (typeof token !== "string" || !token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;

  const [timestampStr, nonce, signature] = parts;
  if (!/^\d+$/.test(timestampStr)) return false;
  if (!/^[0-9a-f]{64}$/i.test(nonce)) return false;
  if (!/^[0-9a-f]{64}$/i.test(signature)) return false;

  const timestamp = Number.parseInt(timestampStr, 10);
  const now = currentMs ?? Date.now();
  if (Number.isNaN(timestamp)) return false;
  if (now - timestamp > CSRF_TOKEN_TTL_MS) return false;
  if (timestamp > now + CLOCK_SKEW_TOLERANCE_MS) return false;

  let secret: Buffer;
  try {
    secret = getCsrfSecret();
  } catch {
    return false;
  }

  const payload = `${timestampStr}.${nonce}`;
  const expectedSignature = crypto.createHmac("sha256", secret).update(payload).digest("hex");

  return timingSafeStringEqual(signature.toLowerCase(), expectedSignature.toLowerCase());
}

export function validateRequestOrigin(
  request: NextRequest | Request,
  isStateChanging = false,
): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite === "cross-site") {
    return false;
  }

  let expectedOrigin: string;
  try {
    const trusted = getTrustedAppOrigin();
    if (trusted) {
      expectedOrigin = trusted;
    } else {
      const url = "nextUrl" in request ? request.nextUrl : new URL(request.url);
      expectedOrigin = url.origin;
    }
  } catch {
    return false;
  }

  const trustedHost = new URL(expectedOrigin).host.toLowerCase();
  const hostHeader = request.headers.get("host")?.toLowerCase();
  if (hostHeader && hostHeader !== trustedHost) {
    return false;
  }

  const origin = request.headers.get("origin");
  if (origin !== null && origin !== undefined) {
    if (origin === "null") return false;
    return origin === expectedOrigin;
  }

  const referer = request.headers.get("referer");
  if (referer) {
    try {
      const refererUrl = new URL(referer);
      return refererUrl.origin === expectedOrigin;
    } catch {
      return false;
    }
  }

  if (isStateChanging) {
    return false;
  }

  return true;
}

export type CsrfVerificationResult =
  | { valid: true }
  | { valid: false; status: 403; error: string };

function extractCookie(request: NextRequest | Request): string | undefined {
  const preferred = getCsrfCookieName();
  const names = preferred === CSRF_COOKIE_BASE_NAME ? [preferred] : [preferred, CSRF_COOKIE_BASE_NAME];

  if ("cookies" in request && typeof (request as NextRequest).cookies?.get === "function") {
    for (const name of names) {
      const val = (request as NextRequest).cookies.get(name)?.value;
      if (val) return val;
    }
  }

  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return undefined;

  for (const name of names) {
    const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    if (match) return decodeURIComponent(match[1]);
  }

  return undefined;
}

export function verifyCsrfProtection(
  request: NextRequest | Request,
): CsrfVerificationResult {
  const method = request.method.toUpperCase();
  const isStateChanging = ["POST", "PUT", "PATCH", "DELETE"].includes(method);

  if (!validateRequestOrigin(request, isStateChanging)) {
    return { valid: false, status: 403, error: "Permintaan tidak valid." };
  }

  if (!isStateChanging) {
    return { valid: true };
  }

  const cookieToken = extractCookie(request);
  const headerToken = request.headers.get(CSRF_HEADER_NAME) ?? request.headers.get("x-csrf-token");

  if (!cookieToken || !headerToken) {
    return { valid: false, status: 403, error: "Permintaan tidak valid." };
  }

  if (!timingSafeStringEqual(cookieToken, headerToken)) {
    return { valid: false, status: 403, error: "Permintaan tidak valid." };
  }

  if (!validateCsrfToken(cookieToken)) {
    return { valid: false, status: 403, error: "Permintaan tidak valid." };
  }

  return { valid: true };
}
