import "server-only";
import { getIronSession, type SessionOptions } from "iron-session";
import { cookies } from "next/headers";

export type UserIdentity = { id: string; name: string; email: string };
export type AuthSession = { accessToken: string; refreshToken: string; user: UserIdentity };
const ttl = 7 * 24 * 60 * 60;

export function getAuthCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/" as const,
    maxAge: ttl,
  };
}

export class SessionConfigurationError extends Error {
  constructor() { super("Invalid session configuration"); this.name = "SessionConfigurationError"; }
}

function options(): SessionOptions {
  const password = process.env.SESSION_SECRET;
  if (!password || Buffer.byteLength(password, "utf8") < 32) throw new SessionConfigurationError();
  return { password, cookieName: "fms_session", ttl, cookieOptions: getAuthCookieOptions() };
}

export async function getAuthSession() {
  return getIronSession<AuthSession>(await cookies(), options());
}
