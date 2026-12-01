import { JwtService } from "@nestjs/jwt";
import { UnauthorizedException } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../prisma/prisma.service.js";
import { AuthService } from "./auth.service.js";
import { hashRefreshToken } from "./refresh-recovery.js";

const runIntegration = process.env.RUN_DB_INTEGRATION_TESTS === "1";

type DatabaseIdentity = {
  protocol: string;
  hostname: string;
  port: string;
  database: string;
};

const POSTGRES_PROTOCOLS = new Set(["postgres:", "postgresql:"]);

function normalizeHostname(hostname: string): string {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");

  return normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "::1"
    ? "loopback"
    : normalized;
}

function databaseIdentity(
  rawUrl: string | undefined,
  variable: string,
): DatabaseIdentity {
  if (!rawUrl) {
    throw new Error(
      `Cannot verify integration test database: ${variable} is not configured.`,
    );
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(
      `Cannot verify integration test database: ${variable} is not a valid URL.`,
    );
  }

  if (!POSTGRES_PROTOCOLS.has(url.protocol.toLowerCase())) {
    throw new Error(
      `Cannot verify integration test database: ${variable} must use postgres:// or postgresql://.`,
    );
  }

  if (!url.hostname) {
    throw new Error(
      `Cannot verify integration test database: ${variable} does not include a hostname.`,
    );
  }

  let database: string;
  try {
    database = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  } catch {
    throw new Error(
      `Cannot verify integration test database: ${variable} has an invalid database name.`,
    );
  }

  if (!database) {
    throw new Error(
      `Cannot verify integration test database: ${variable} does not include a database name.`,
    );
  }

  return {
    protocol: "postgres:",
    hostname: normalizeHostname(url.hostname),
    port: url.port || "5432",
    database,
  };
}

function assertDedicatedTestDatabase(
  testUrl: string | undefined,
  developmentUrl: string | undefined,
): string {
  const testIdentity = databaseIdentity(testUrl, "TEST_DATABASE_URL");
  const developmentIdentity = databaseIdentity(
    developmentUrl,
    "DATABASE_URL",
  );

  if (
    testIdentity.protocol === developmentIdentity.protocol &&
    testIdentity.hostname === developmentIdentity.hostname &&
    testIdentity.port === developmentIdentity.port &&
    testIdentity.database === developmentIdentity.database
  ) {
    throw new Error(
      "Refusing to run integration tests against the development database " +
        `(${testIdentity.hostname}:${testIdentity.port}/${testIdentity.database}). ` +
        "Set TEST_DATABASE_URL to a dedicated test database.",
    );
  }

  return testUrl!;
}

describe.skipIf(!runIntegration)(
  "AuthService.refresh (PostgreSQL concurrency)",
  () => {
    let prisma: PrismaService;
    let service: AuthService;
    const createdUserIds: string[] = [];

    beforeAll(async () => {
      // Verify the target before any database operation, then point
      // PrismaService's DATABASE_URL at the dedicated test database (which
      // must already have migrations applied).
      const testDatabaseUrl = assertDedicatedTestDatabase(
        process.env.TEST_DATABASE_URL,
        process.env.DATABASE_URL,
      );
      process.env.DATABASE_URL = testDatabaseUrl;
      process.env.REFRESH_RECOVERY_ENCRYPTION_KEY = Buffer.alloc(
        32,
        11,
      ).toString("base64");
      process.env.REFRESH_RECOVERY_ENCRYPTION_KEY_VERSION = "integration";
      process.env.REFRESH_RECOVERY_WINDOW_SECONDS = "60";

      prisma = new PrismaService();
      await prisma.$connect();

      const jwt = new JwtService({
        secret: process.env.JWT_SECRET ?? "integration-test-secret",
      });
      service = new AuthService(prisma, jwt);
    });

    afterAll(async () => {
      if (!prisma) return;

      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({
          where: { id: { in: createdUserIds } },
        });
      }

      await prisma.$disconnect();
    });

    async function createSession() {
      const user = await prisma.user.create({
        data: {
          name: "Integration User",
          email: `integration-${randomBytes(8).toString("hex")}@example.test`,
          passwordHash: "not-used-by-refresh",
        },
        select: { id: true },
      });
      createdUserIds.push(user.id);

      const refreshToken = randomBytes(32).toString("base64url");
      const tokenHash = hashRefreshToken(refreshToken);
      const session = await prisma.userSession.create({
        data: {
          userId: user.id,
          refreshTokenHash: tokenHash,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
        select: { id: true },
      });
      await prisma.refreshToken.create({
        data: {
          sessionId: session.id,
          tokenHash,
        },
        select: { id: true },
      });

      return {
        sessionId: session.id,
        refreshToken,
        tokenHash,
      };
    }

    it("mengembalikan hasil yang sama untuk lima refresh bersamaan dan hanya merotasi sekali", async () => {
      const { sessionId, refreshToken, tokenHash } = await createSession();

      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          service.refresh({ refreshToken }),
        ),
      );

      expect(new Set(results.map((result) => result.refreshToken)).size).toBe(1);
      for (const result of results) {
        expect(typeof result.accessToken).toBe("string");
      }

      const first = results[0];
      const nextTokenHash = hashRefreshToken(first.refreshToken);
      const oldToken = await prisma.refreshToken.findUnique({
        where: { tokenHash },
        select: { id: true, usedAt: true },
      });
      const session = await prisma.userSession.findUnique({
        where: { id: sessionId },
        select: { refreshTokenHash: true, revokedAt: true },
      });
      const tokens = await prisma.refreshToken.findMany({
        where: { sessionId },
        select: { tokenHash: true },
      });
      const rotation = await prisma.refreshTokenRotation.findUnique({
        where: { refreshTokenId: oldToken!.id },
      });

      expect(oldToken?.usedAt).toBeInstanceOf(Date);
      expect(session?.revokedAt).toBeNull();
      expect(session?.refreshTokenHash).toBe(nextTokenHash);
      expect(tokens).toHaveLength(2);
      expect(rotation).not.toBeNull();
      expect(rotation?.nextTokenHash).toBe(nextTokenHash);
      expect(
        Buffer.from(rotation!.ciphertext).toString("utf8"),
      ).not.toContain(first.refreshToken);

      const retry = await service.refresh({ refreshToken });
      expect(retry.refreshToken).toBe(first.refreshToken);

      const rotationsAfterRetry = await prisma.refreshTokenRotation.count({
        where: { sessionId },
      });
      expect(rotationsAfterRetry).toBe(1);
    });

    it("tetap mencabut session ketika token lama dipakai setelah session maju ke rotasi lain", async () => {
      const { sessionId, refreshToken } = await createSession();

      const first = await service.refresh({ refreshToken });
      await service.refresh({ refreshToken: first.refreshToken });

      await expect(service.refresh({ refreshToken })).rejects.toBeInstanceOf(
        UnauthorizedException,
      );

      const session = await prisma.userSession.findUnique({
        where: { id: sessionId },
        select: { revokedAt: true },
      });
      expect(session?.revokedAt).toBeInstanceOf(Date);
    });

    it("mencabut session ketika recovery record terhubung ke session lain", async () => {
      const { sessionId, refreshToken, tokenHash } = await createSession();
      const otherSession = await createSession();

      await service.refresh({ refreshToken });

      const oldToken = await prisma.refreshToken.findUnique({
        where: { tokenHash },
        select: { id: true },
      });

      await prisma.refreshTokenRotation.update({
        where: { refreshTokenId: oldToken!.id },
        data: { sessionId: otherSession.sessionId },
      });

      await expect(service.refresh({ refreshToken })).rejects.toBeInstanceOf(
        UnauthorizedException,
      );

      const [session, unrelatedSession] = await Promise.all([
        prisma.userSession.findUnique({
          where: { id: sessionId },
          select: { revokedAt: true },
        }),
        prisma.userSession.findUnique({
          where: { id: otherSession.sessionId },
          select: { revokedAt: true },
        }),
      ]);

      expect(session?.revokedAt).toBeInstanceOf(Date);
      expect(unrelatedSession?.revokedAt).toBeNull();
    });

    it("mencabut session ketika recovery window sudah kedaluwarsa", async () => {
      const { sessionId, refreshToken, tokenHash } = await createSession();

      await service.refresh({ refreshToken });

      const oldToken = await prisma.refreshToken.findUnique({
        where: { tokenHash },
        select: { id: true },
      });
      await prisma.refreshTokenRotation.update({
        where: { refreshTokenId: oldToken!.id },
        data: { expiresAt: new Date(Date.now() - 1) },
      });

      await expect(service.refresh({ refreshToken })).rejects.toBeInstanceOf(
        UnauthorizedException,
      );

      const session = await prisma.userSession.findUnique({
        where: { id: sessionId },
        select: { revokedAt: true },
      });
      expect(session?.revokedAt).toBeInstanceOf(Date);
    });

    it("tidak meninggalkan state rotasi parsial ketika penyimpanan recovery gagal", async () => {
      const { sessionId, refreshToken, tokenHash } = await createSession();

      const oldToken = await prisma.refreshToken.findUnique({
        where: { tokenHash },
        select: { id: true },
      });
      await prisma.refreshTokenRotation.create({
        data: {
          refreshTokenId: oldToken!.id,
          sessionId,
          nextTokenHash: "conflicting-rotation",
          ciphertext: new Uint8Array([1]),
          iv: new Uint8Array(12),
          authTag: new Uint8Array(16),
          keyVersion: "integration",
          expiresAt: new Date(Date.now() + 60_000),
        },
      });

      await expect(service.refresh({ refreshToken })).rejects.toThrow();

      const oldTokenAfter = await prisma.refreshToken.findUnique({
        where: { tokenHash },
        select: { usedAt: true },
      });
      const sessionAfter = await prisma.userSession.findUnique({
        where: { id: sessionId },
        select: { refreshTokenHash: true, revokedAt: true },
      });
      const tokenCount = await prisma.refreshToken.count({
        where: { sessionId },
      });

      expect(oldTokenAfter?.usedAt).toBeNull();
      expect(sessionAfter?.refreshTokenHash).toBe(tokenHash);
      expect(sessionAfter?.revokedAt).toBeNull();
      expect(tokenCount).toBe(1);
    });
  },
);
