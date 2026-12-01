import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/errors.ts";
import {
  getAuthSession,
  SessionConfigurationError,
} from "./session.ts";
import { serverApiRequest } from "../api/server.ts";
import { verifyServerSession } from "./verified-session.ts";

vi.mock("server-only", () => ({}));

vi.mock("./session.ts", () => ({
  getAuthSession: vi.fn(),
  SessionConfigurationError: class SessionConfigurationError extends Error {
    constructor() {
      super("Invalid session configuration");
      this.name = "SessionConfigurationError";
    }
  },
}));

vi.mock("../api/server.ts", () => ({
  serverApiRequest: vi.fn(),
}));

const accessToken = "synthetic-access-token";
const refreshToken = "synthetic-refresh-token";

const validProfile = {
  user: {
    id: "user-test-123",
    email: "test@example.invalid",
  },
};

function makeSession(overrides = {}) {
  return {
    accessToken,
    refreshToken,
    user: {
      id: "user-test-123",
      name: "Test User",
      email: "test@example.invalid",
    },
    save: vi.fn(),
    destroy: vi.fn(),
    ...overrides,
  };
}

describe("verifyServerSession", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getAuthSession).mockResolvedValue(makeSession());
    vi.mocked(serverApiRequest).mockResolvedValue(validProfile);
  });

  it("returns ANONYMOUS when neither token exists", async () => {
    vi.mocked(getAuthSession).mockResolvedValue(
      makeSession({ accessToken: "", refreshToken: "" }),
    );

    await expect(verifyServerSession()).resolves.toEqual({
      status: "ANONYMOUS",
    });

    expect(serverApiRequest).not.toHaveBeenCalled();
  });

  it("returns ANONYMOUS when tokens contain only whitespace", async () => {
    vi.mocked(getAuthSession).mockResolvedValue(
      makeSession({ accessToken: "  ", refreshToken: "\t" }),
    );

    await expect(verifyServerSession()).resolves.toEqual({
      status: "ANONYMOUS",
    });

    expect(serverApiRequest).not.toHaveBeenCalled();
  });

  it("returns NEEDS_REFRESH when only a refresh token exists", async () => {
    vi.mocked(getAuthSession).mockResolvedValue(
      makeSession({ accessToken: "", refreshToken }),
    );

    await expect(verifyServerSession()).resolves.toEqual({
      status: "NEEDS_REFRESH",
    });

    expect(serverApiRequest).not.toHaveBeenCalled();
  });

  it("returns the verified backend identity for a valid profile", async () => {
    const result = await verifyServerSession();

    expect(result).toEqual({
      status: "AUTHENTICATED",
      user: {
        id: "user-test-123",
        email: "test@example.invalid",
      },
    });

    expect(serverApiRequest).toHaveBeenCalledWith("auth/profile", {
      refreshOnUnauthorized: false,
    });
  });

  it("does not expose session tokens in the authenticated result", async () => {
    const result = await verifyServerSession();

    expect(JSON.stringify(result)).not.toContain(accessToken);
    expect(JSON.stringify(result)).not.toContain(refreshToken);
  });

  it("does not attempt to refresh or mutate cookies during profile verification", async () => {
    const session = makeSession();

    vi.mocked(getAuthSession).mockResolvedValue(session);

    await verifyServerSession();

    expect(serverApiRequest).toHaveBeenCalledWith("auth/profile", {
      refreshOnUnauthorized: false,
    });
    expect(session.save).not.toHaveBeenCalled();
    expect(session.destroy).not.toHaveBeenCalled();
  });

  it("returns PROFILE_RESPONSE when the profile response is null", async () => {
    vi.mocked(serverApiRequest).mockResolvedValue(null);

    await expect(verifyServerSession()).resolves.toEqual({
      status: "UNAVAILABLE",
      reason: "PROFILE_RESPONSE",
    });
  });

  it("returns PROFILE_RESPONSE when the profile has no user object", async () => {
    vi.mocked(serverApiRequest).mockResolvedValue({});

    await expect(verifyServerSession()).resolves.toEqual({
      status: "UNAVAILABLE",
      reason: "PROFILE_RESPONSE",
    });
  });

  it("returns PROFILE_RESPONSE when the user id is invalid", async () => {
    vi.mocked(serverApiRequest).mockResolvedValue({
      user: { id: " ", email: "test@example.invalid" },
    });

    await expect(verifyServerSession()).resolves.toEqual({
      status: "UNAVAILABLE",
      reason: "PROFILE_RESPONSE",
    });
  });

  it("returns PROFILE_RESPONSE when the user email is invalid", async () => {
    vi.mocked(serverApiRequest).mockResolvedValue({
      user: { id: "user-test-123", email: " " },
    });

    await expect(verifyServerSession()).resolves.toEqual({
      status: "UNAVAILABLE",
      reason: "PROFILE_RESPONSE",
    });
  });

  it("returns NEEDS_REFRESH when the backend responds 401 and a refresh token exists", async () => {
    vi.mocked(serverApiRequest).mockRejectedValue(
      new ApiError("Unauthorized", "unauthorized", 401),
    );

    await expect(verifyServerSession()).resolves.toEqual({
      status: "NEEDS_REFRESH",
    });
  });

  it("returns ANONYMOUS when the backend responds 401 and no refresh token exists", async () => {
    vi.mocked(getAuthSession).mockResolvedValue(
      makeSession({ refreshToken: "" }),
    );
    vi.mocked(serverApiRequest).mockRejectedValue(
      new ApiError("Unauthorized", "unauthorized", 401),
    );

    await expect(verifyServerSession()).resolves.toEqual({
      status: "ANONYMOUS",
    });
  });

  it("returns BACKEND unavailable for a 403 response", async () => {
    vi.mocked(serverApiRequest).mockRejectedValue(
      new ApiError("Forbidden", "forbidden", 403),
    );

    await expect(verifyServerSession()).resolves.toEqual({
      status: "UNAVAILABLE",
      reason: "BACKEND",
    });
  });

  it("returns BACKEND unavailable for a 429 response", async () => {
    vi.mocked(serverApiRequest).mockRejectedValue(
      new ApiError("Rate limited", "rate-limited", 429),
    );

    await expect(verifyServerSession()).resolves.toEqual({
      status: "UNAVAILABLE",
      reason: "BACKEND",
    });
  });

  it("returns BACKEND unavailable for a 5xx response", async () => {
    vi.mocked(serverApiRequest).mockRejectedValue(
      new ApiError("Unavailable", "unavailable", 503),
    );

    await expect(verifyServerSession()).resolves.toEqual({
      status: "UNAVAILABLE",
      reason: "BACKEND",
    });
  });

  it("returns SESSION_CONFIGURATION when session configuration is invalid", async () => {
    vi.mocked(getAuthSession).mockRejectedValue(
      new SessionConfigurationError(),
    );

    await expect(verifyServerSession()).resolves.toEqual({
      status: "UNAVAILABLE",
      reason: "SESSION_CONFIGURATION",
    });

    expect(serverApiRequest).not.toHaveBeenCalled();
  });

  it("returns SESSION_READ when reading the session fails for another reason", async () => {
    vi.mocked(getAuthSession).mockRejectedValue(
      new Error("Synthetic session read failure"),
    );

    await expect(verifyServerSession()).resolves.toEqual({
      status: "UNAVAILABLE",
      reason: "SESSION_READ",
    });

    expect(serverApiRequest).not.toHaveBeenCalled();
  });

  it("returns BACKEND unavailable for a network error", async () => {
    vi.mocked(serverApiRequest).mockRejectedValue(
      new ApiError("Network unavailable", "network"),
    );

    await expect(verifyServerSession()).resolves.toEqual({
      status: "UNAVAILABLE",
      reason: "BACKEND",
    });
  });
});