import { ConflictException, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Test, TestingModule } from "@nestjs/testing";
import { createHash } from "node:crypto";
import { Prisma } from "../generated/prisma/client.js";
import { PrismaService } from "../prisma/prisma.service.js";
import * as argon2 from "argon2";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthService } from "./auth.service.js";
import { LoginDto } from "./dto/login.dto.js";
import { RegisterDto } from "./dto/register.dto.js";

vi.mock("argon2", async (importOriginal) => {
  const actual = await importOriginal<typeof import("argon2")>();

  return {
    ...actual,
    hash: vi.fn(),
    verify: vi.fn(),
  };
});

describe("AuthService.register", () => {
  let service: AuthService;
  let findUnique: ReturnType<typeof vi.fn>;
  let create: ReturnType<typeof vi.fn>;
  let signAsync: ReturnType<typeof vi.fn>;

  const dto: RegisterDto = {
    name: "  Ada Lovelace  ",
    email: "  ADA@example.com  ",
    password: "secure-password",
  };

  beforeEach(async () => {
    findUnique = vi.fn().mockResolvedValue(null);
    create = vi.fn();
    signAsync = vi.fn();
    vi.mocked(argon2.hash).mockReset().mockResolvedValue("hashed-password");

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: PrismaService,
          useValue: { user: { findUnique, create } },
        },
        { provide: JwtService, useValue: { signAsync } },
      ],
    }).compile();

    service = module.get(AuthService);
  });

  it("normalizes input, hashes with Argon2id, and returns only public user fields", async () => {
    const createdAt = new Date("2025-01-01T00:00:00.000Z");
    const user = {
      id: "user-1",
      name: "Ada Lovelace",
      email: "ada@example.com",
      createdAt,
    };
    create.mockResolvedValue(user);

    const result = await service.register(dto);

    expect(findUnique).toHaveBeenCalledWith({
      where: { email: "ada@example.com" },
    });
    expect(argon2.hash).toHaveBeenCalledWith("secure-password", {
      type: argon2.argon2id,
    });
    expect(create).toHaveBeenCalledWith({
      data: {
        name: "Ada Lovelace",
        email: "ada@example.com",
        passwordHash: "hashed-password",
      },
      select: { id: true, name: true, email: true, createdAt: true },
    });
    expect(result).toEqual({ message: "Registrasi berhasil", user });
    expect(result).not.toHaveProperty("passwordHash");
    expect(result.user).not.toHaveProperty("passwordHash");
    expect(signAsync).not.toHaveBeenCalled();
  });

  it("rejects an existing email before hashing or creating a user", async () => {
    findUnique.mockResolvedValue({ id: "existing-user" });

    await expect(service.register(dto)).rejects.toBeInstanceOf(ConflictException);
    expect(argon2.hash).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("maps a Prisma P2002 error to ConflictException", async () => {
    const error = new Prisma.PrismaClientKnownRequestError(
      "Unique constraint failed",
      { code: "P2002", clientVersion: "7.10.1" },
    );
    create.mockRejectedValue(error);

    await expect(service.register(dto)).rejects.toBeInstanceOf(ConflictException);
  });

  it("propagates other database errors unchanged", async () => {
    const error = new Error("database unavailable");
    create.mockRejectedValue(error);

    await expect(service.register(dto)).rejects.toBe(error);
  });
});

describe("AuthService.login", () => {
  let service: AuthService;
  let findUnique: ReturnType<typeof vi.fn>;
  let create: ReturnType<typeof vi.fn>;
  let signAsync: ReturnType<typeof vi.fn>;
  let sessionCreate: ReturnType<typeof vi.fn>;
  let refreshTokenCreate: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let transactionCommitted: boolean;

  const dto: LoginDto = {
    email: "  ADA@example.com  ",
    password: "secure-password",
  };

  const user = {
    id: "user-1",
    name: "Ada Lovelace",
    email: "ada@example.com",
    passwordHash: "stored-hash",
  };

  beforeEach(async () => {
    findUnique = vi.fn().mockResolvedValue(user);
    create = vi.fn();
    signAsync = vi.fn().mockResolvedValue("signed-access-token");
    sessionCreate = vi.fn().mockResolvedValue({ id: "session-1" });
    refreshTokenCreate = vi.fn().mockResolvedValue({ id: "refresh-token-1" });
    const transactionClient = {
      userSession: { create: sessionCreate },
      refreshToken: { create: refreshTokenCreate },
    };
    transactionCommitted = false;
    transaction = vi.fn(
      async (operation: (client: typeof transactionClient) => Promise<unknown>) => {
        const result = await operation(transactionClient);
        transactionCommitted = true;
        return result;
      },
    );
    vi.mocked(argon2.verify).mockReset().mockResolvedValue(true);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: PrismaService,
          useValue: {
            user: { findUnique, create },
            $transaction: transaction,
          },
        },
        { provide: JwtService, useValue: { signAsync } },
      ],
    }).compile();

    service = module.get(AuthService);
  });

  it("normalizes email, creates a hashed seven-day session, and signs its ID into the access token", async () => {
    const now = new Date("2026-11-19T00:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);

    try {
      const result = await service.login(dto);
      const refreshTokenHash = createHash("sha256")
        .update(result.refreshToken)
        .digest("hex");

      expect(findUnique).toHaveBeenCalledWith({
        where: { email: "ada@example.com" },
      });
      expect(argon2.verify).toHaveBeenCalledWith(
        "stored-hash",
        "secure-password",
      );
      expect(transaction).toHaveBeenCalledOnce();
      expect(transactionCommitted).toBe(true);
      expect(sessionCreate).toHaveBeenCalledOnce();
      expect(refreshTokenCreate).toHaveBeenCalledOnce();
      expect(sessionCreate).toHaveBeenCalledWith({
        data: {
          userId: "user-1",
          refreshTokenHash,
          expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
          revokedAt: null,
          createdAt: now,
        },
        select: { id: true },
      });
      expect(refreshTokenCreate).toHaveBeenCalledWith({
        data: {
          sessionId: "session-1",
          tokenHash: refreshTokenHash,
          usedAt: null,
        },
        select: { id: true },
      });
      expect(refreshTokenHash).not.toBe(result.refreshToken);
      expect(result.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(signAsync).toHaveBeenCalledWith({
        sub: "user-1",
        email: "ada@example.com",
        sid: "session-1",
      });
      expect(result).toMatchObject({
        message: "Login berhasil",
        accessToken: "signed-access-token",
        refreshToken: result.refreshToken,
        tokenType: "Bearer",
        expiresIn: 900,
        user: { id: "user-1", name: "Ada Lovelace", email: "ada@example.com" },
      });
      expect(result.user).not.toHaveProperty("passwordHash");
      expect(result).not.toHaveProperty("passwordHash");
      expect(result).not.toHaveProperty("refreshTokenHash");
      expect(result).not.toHaveProperty("session");
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects when the user is not found without verifying or signing", async () => {
    findUnique.mockResolvedValue(null);

    await expect(service.login(dto)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(argon2.verify).not.toHaveBeenCalled();
    expect(signAsync).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
    expect(sessionCreate).not.toHaveBeenCalled();
    expect(refreshTokenCreate).not.toHaveBeenCalled();
  });

  it("rejects an invalid password without signing a token", async () => {
    vi.mocked(argon2.verify).mockResolvedValue(false);

    await expect(service.login(dto)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(argon2.verify).toHaveBeenCalledWith("stored-hash", "secure-password");
    expect(signAsync).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
    expect(sessionCreate).not.toHaveBeenCalled();
    expect(refreshTokenCreate).not.toHaveBeenCalled();
  });

  it("propagates refresh token creation errors from the transaction", async () => {
    const error = new Error("refresh token creation failed");
    refreshTokenCreate.mockRejectedValue(error);

    await expect(service.login(dto)).rejects.toBe(error);
    expect(transaction).toHaveBeenCalledOnce();
    expect(sessionCreate).toHaveBeenCalledOnce();
    expect(refreshTokenCreate).toHaveBeenCalledOnce();
    expect(signAsync).not.toHaveBeenCalled();
    expect(transactionCommitted).toBe(false);
  });

  it("propagates JWT signing errors unchanged", async () => {
    const error = new Error("JWT signing failed");
    signAsync.mockRejectedValue(error);

    await expect(service.login(dto)).rejects.toBe(error);
    expect(transaction).toHaveBeenCalledOnce();
    expect(sessionCreate).toHaveBeenCalledOnce();
    expect(refreshTokenCreate).toHaveBeenCalledOnce();
    expect(transactionCommitted).toBe(false);
  });
});

describe("AuthService.refresh", () => {
  let service: AuthService;
  let findRefreshToken: ReturnType<typeof vi.fn>;
  let updateRefreshToken: ReturnType<typeof vi.fn>;
  let createRefreshToken: ReturnType<typeof vi.fn>;
  let updateSession: ReturnType<typeof vi.fn>;
  let findUser: ReturnType<typeof vi.fn>;
  let signAsync: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let transactionCommitted: boolean;

  const oldRefreshToken = "refresh-token-lama";
  const oldTokenHash = createHash("sha256")
    .update(oldRefreshToken)
    .digest("hex");
  const session = {
    id: "session-1",
    userId: "user-1",
    refreshTokenHash: oldTokenHash,
    revokedAt: null,
    expiresAt: new Date("2099-01-01T00:00:00.000Z"),
  };
  const refreshTokenRecord = {
    id: "refresh-token-1",
    usedAt: null,
    session,
  };

  beforeEach(async () => {
    findRefreshToken = vi.fn().mockResolvedValue(refreshTokenRecord);
    updateRefreshToken = vi.fn().mockResolvedValue({ count: 1 });
    createRefreshToken = vi.fn().mockResolvedValue({ id: "refresh-token-2" });
    updateSession = vi.fn().mockResolvedValue({ count: 1 });
    findUser = vi.fn().mockResolvedValue({
      id: "user-1",
      email: "ada@example.com",
    });
    signAsync = vi.fn().mockResolvedValue("access-token-baru");
    transactionCommitted = false;

    const transactionClient = {
      refreshToken: { updateMany: updateRefreshToken, create: createRefreshToken },
      userSession: { updateMany: updateSession },
      user: { findUnique: findUser },
    };
    transaction = vi.fn(
      async (operation: (client: typeof transactionClient) => Promise<unknown>) => {
        const result = await operation(transactionClient);
        transactionCommitted = true;
        return result;
      },
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: PrismaService,
          useValue: {
            refreshToken: { findUnique: findRefreshToken },
            $transaction: transaction,
          },
        },
        { provide: JwtService, useValue: { signAsync } },
      ],
    }).compile();

    service = module.get(AuthService);
  });

  it("merotasi token secara atomik dan memperpanjang masa session tujuh hari", async () => {
    const now = new Date("2026-11-19T12:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);

    try {
      const result = await service.refresh({ refreshToken: oldRefreshToken });
      const nextTokenHash = createHash("sha256")
        .update(result.refreshToken)
        .digest("hex");

      expect(findRefreshToken).toHaveBeenCalledWith({
        where: { tokenHash: oldTokenHash },
        select: {
          id: true,
          usedAt: true,
          session: {
            select: {
              id: true,
              userId: true,
              refreshTokenHash: true,
              revokedAt: true,
              expiresAt: true,
            },
          },
        },
      });
      expect(transaction).toHaveBeenCalledOnce();
      expect(transactionCommitted).toBe(true);
      expect(updateRefreshToken).toHaveBeenCalledOnce();
      expect(updateRefreshToken).toHaveBeenCalledWith({
        where: { id: "refresh-token-1", usedAt: null },
        data: { usedAt: now },
      });
      expect(updateSession).toHaveBeenCalledWith({
        where: {
          id: "session-1",
          userId: "user-1",
          refreshTokenHash: oldTokenHash,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: {
          refreshTokenHash: nextTokenHash,
          expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
        },
      });
      expect(createRefreshToken).toHaveBeenCalledOnce();
      expect(createRefreshToken).toHaveBeenCalledWith({
        data: {
          sessionId: "session-1",
          tokenHash: nextTokenHash,
          usedAt: null,
        },
        select: { id: true },
      });
      expect(result.refreshToken).not.toBe(oldRefreshToken);
      expect(result.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(nextTokenHash).not.toBe(result.refreshToken);
      expect(signAsync).toHaveBeenCalledWith({
        sub: "user-1",
        email: "ada@example.com",
        sid: "session-1",
      });
      expect(result).toEqual({
        accessToken: "access-token-baru",
        tokenType: "Bearer",
        expiresIn: 900,
        refreshToken: result.refreshToken,
      });
      expect(result).not.toHaveProperty("refreshTokenHash");
      expect(result).not.toHaveProperty("session");
      expect(result).not.toHaveProperty("userSession");
    } finally {
      vi.useRealTimers();
    }
  });

  it("menolak token yang tidak ditemukan", async () => {
    findRefreshToken.mockResolvedValue(null);

    await expect(
      service.refresh({ refreshToken: oldRefreshToken }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each([
    ["session dicabut", { ...session, revokedAt: new Date() }],
    ["session kedaluwarsa", { ...session, expiresAt: new Date("2000-01-01") }],
    ["hash aktif berbeda", { ...session, refreshTokenHash: "hash-lain" }],
  ])("menolak token saat %s", async (_case, invalidSession) => {
    findRefreshToken.mockResolvedValue({
      ...refreshTokenRecord,
      session: invalidSession,
    });

    await expect(
      service.refresh({ refreshToken: oldRefreshToken }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(transaction).not.toHaveBeenCalled();
    expect(updateRefreshToken).not.toHaveBeenCalled();
  });

  it("mencabut session dan commit sebelum menolak refresh token yang sudah digunakan", async () => {
    findRefreshToken.mockResolvedValue({
      ...refreshTokenRecord,
      usedAt: new Date("2026-11-18T00:00:00.000Z"),
    });

    await expect(
      service.refresh({ refreshToken: oldRefreshToken }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(transaction).toHaveBeenCalledOnce();
    expect(updateSession).toHaveBeenCalledWith({
      where: { id: "session-1", revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(transactionCommitted).toBe(true);
    expect(createRefreshToken).not.toHaveBeenCalled();
    expect(signAsync).not.toHaveBeenCalled();
  });

  it("mencabut session setelah conditional update mendeteksi pemakaian bersamaan", async () => {
    updateRefreshToken.mockResolvedValue({ count: 0 });

    await expect(
      service.refresh({ refreshToken: oldRefreshToken }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(updateRefreshToken).toHaveBeenCalledWith({
      where: { id: "refresh-token-1", usedAt: null },
      data: { usedAt: expect.any(Date) },
    });
    expect(updateSession).toHaveBeenCalledWith({
      where: { id: "session-1", revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(transactionCommitted).toBe(true);
    expect(createRefreshToken).not.toHaveBeenCalled();
    expect(signAsync).not.toHaveBeenCalled();
  });

  it("membatalkan transaksi jika session berubah sebelum conditional update", async () => {
    updateSession.mockResolvedValue({ count: 0 });

    await expect(
      service.refresh({ refreshToken: oldRefreshToken }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(transaction).toHaveBeenCalledOnce();
    expect(updateRefreshToken).toHaveBeenCalledOnce();
    expect(createRefreshToken).not.toHaveBeenCalled();
    expect(signAsync).not.toHaveBeenCalled();
    expect(transactionCommitted).toBe(false);
  });

  it("meneruskan kegagalan pembuatan record token baru dan membatalkan transaksi", async () => {
    const error = new Error("pembuatan refresh token gagal");
    createRefreshToken.mockRejectedValue(error);

    await expect(
      service.refresh({ refreshToken: oldRefreshToken }),
    ).rejects.toBe(error);

    expect(transactionCommitted).toBe(false);
    expect(signAsync).not.toHaveBeenCalled();
  });

  it("meneruskan kegagalan signing dan membatalkan transaksi", async () => {
    const error = new Error("JWT signing gagal");
    signAsync.mockRejectedValue(error);

    await expect(
      service.refresh({ refreshToken: oldRefreshToken }),
    ).rejects.toBe(error);

    expect(createRefreshToken).toHaveBeenCalledOnce();
    expect(transactionCommitted).toBe(false);
  });

  it("hanya menghasilkan satu rotasi dan mencabut session pada dua refresh bersamaan", async () => {
    let tokenWasUsed = false;
    let activeSessionHash = oldTokenHash;
    let sessionWasRevoked = false;

    updateRefreshToken.mockImplementation(async () => {
      if (tokenWasUsed) {
        return { count: 0 };
      }
      tokenWasUsed = true;
      return { count: 1 };
    });
    updateSession.mockImplementation(async (args) => {
      if (args.data.revokedAt) {
        if (sessionWasRevoked) {
          return { count: 0 };
        }
        sessionWasRevoked = true;
        return { count: 1 };
      }

      if (sessionWasRevoked || args.where.refreshTokenHash !== activeSessionHash) {
        return { count: 0 };
      }
      activeSessionHash = args.data.refreshTokenHash;
      return { count: 1 };
    });

    const outcomes = await Promise.allSettled([
      service.refresh({ refreshToken: oldRefreshToken }),
      service.refresh({ refreshToken: oldRefreshToken }),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === "rejected")).toHaveLength(1);
    const rejected = outcomes.find((outcome) => outcome.status === "rejected");
    expect(rejected?.status).toBe("rejected");
    if (rejected?.status === "rejected") {
      expect(rejected.reason).toBeInstanceOf(UnauthorizedException);
    }
    expect(updateRefreshToken).toHaveBeenCalledTimes(2);
    expect(createRefreshToken).toHaveBeenCalledOnce();
    expect(signAsync).toHaveBeenCalledOnce();
    expect(sessionWasRevoked).toBe(true);
    expect(transaction).toHaveBeenCalledTimes(2);
  });
});

describe("AuthService.logout", () => {
  let service: AuthService;
  let updateSession: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    updateSession = vi.fn().mockResolvedValue({ count: 1 });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: PrismaService,
          useValue: { userSession: { updateMany: updateSession } },
        },
        { provide: JwtService, useValue: { signAsync: vi.fn() } },
      ],
    }).compile();

    service = module.get(AuthService);
  });

  it("mencabut session milik user terautentikasi secara bersyarat", async () => {
    await expect(service.logout("user-1", "session-1")).resolves.toEqual({
      message: "Logout berhasil",
    });

    expect(updateSession).toHaveBeenCalledWith({
      where: { id: "session-1", userId: "user-1", revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it("tetap berhasil jika session sudah dicabut sebelumnya", async () => {
    updateSession.mockResolvedValue({ count: 0 });

    await expect(service.logout("user-1", "session-1")).resolves.toEqual({
      message: "Logout berhasil",
    });
  });

  it("meneruskan kegagalan Prisma", async () => {
    const error = new Error("database tidak tersedia");
    updateSession.mockRejectedValue(error);

    await expect(service.logout("user-1", "session-1")).rejects.toBe(error);
  });
});
