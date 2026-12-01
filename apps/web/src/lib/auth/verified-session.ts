import "server-only";
import { ApiError } from "../api/errors";
import { serverApiRequest } from "../api/server";
import { getAuthSession, SessionConfigurationError } from "./session";

export type VerifiedSessionUser = {
  id: string;
  email: string;
};

export type VerifiedSessionResult =
  | { status: "AUTHENTICATED"; user: VerifiedSessionUser }
  | { status: "ANONYMOUS" }
  | { status: "NEEDS_REFRESH" }
  | {
      status: "UNAVAILABLE";
      reason:
        | "SESSION_CONFIGURATION"
        | "SESSION_READ"
        | "BACKEND"
        | "PROFILE_RESPONSE";
    };

type ProfileResponse = {
  user: VerifiedSessionUser;
};

function parseProfileResponse(value: unknown): ProfileResponse | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const user = (value as Record<string, unknown>).user;
  if (!user || typeof user !== "object" || Array.isArray(user)) return null;

  const profile = user as Record<string, unknown>;
  if (
    typeof profile.id !== "string" || !profile.id.trim() ||
    typeof profile.email !== "string" || !profile.email.trim()
  ) {
    return null;
  }

  return {
    user: {
      id: profile.id,
      email: profile.email,
    },
  };
}

/**
 * Checks the backend profile without mutating cookies or refreshing tokens.
 * Cookie mutations and refresh operations belong in Route Handlers.
 */
export async function verifyServerSession(): Promise<VerifiedSessionResult> {
  let session;
  try {
    session = await getAuthSession();
  } catch (error) {
    return {
      status: "UNAVAILABLE",
      reason:
        error instanceof SessionConfigurationError
          ? "SESSION_CONFIGURATION"
          : "SESSION_READ",
    };
  }

  const accessToken =
    typeof session.accessToken === "string" ? session.accessToken.trim() : "";
  const refreshToken =
    typeof session.refreshToken === "string" ? session.refreshToken.trim() : "";

  if (!accessToken) {
    return refreshToken
      ? { status: "NEEDS_REFRESH" }
      : { status: "ANONYMOUS" };
  }

  try {
    const response = await serverApiRequest<unknown>("auth/profile", {
      refreshOnUnauthorized: false,
    });
    const profile = parseProfileResponse(response);

    if (!profile) {
      return { status: "UNAVAILABLE", reason: "PROFILE_RESPONSE" };
    }

    return { status: "AUTHENTICATED", user: profile.user };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      return refreshToken
        ? { status: "NEEDS_REFRESH" }
        : { status: "ANONYMOUS" };
    }

    return { status: "UNAVAILABLE", reason: "BACKEND" };
  }
}