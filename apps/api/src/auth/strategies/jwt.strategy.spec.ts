import { UnauthorizedException } from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaService } from "../../prisma/prisma.service.js";
import { JwtPayload, JwtStrategy } from "./jwt.strategy.js";

describe("JwtStrategy", () => {
  const originalJwtSecret = process.env.JWT_SECRET;
  let strategy: JwtStrategy;
  let findUnique: ReturnType<typeof vi.fn>;
  let findSession: ReturnType<typeof vi.fn>;
  let prisma: {
    user: { findUnique: ReturnType<typeof vi.fn> };
    userSession: { findUnique: ReturnType<typeof vi.fn> };
  };
  let module: TestingModule;

  const user = { id: "user-1", email: "ada-database@example.com" };
  const session = {
    id: "session-1",
    userId: "user-1",
    revokedAt: null,
    expiresAt: new Date("2099-01-01T00:00:00.000Z"),
  };
  const validPayload: JwtPayload = {
    sub: "user-1",
    email: "email-dari-token@example.com",
    sid: "session-1",
  };

  beforeEach(async () => {
    process.env.JWT_SECRET = "unit-test-secret";
    findUnique = vi.fn().mockResolvedValue(user);
    findSession = vi.fn().mockResolvedValue(session);
    prisma = {
      user: { findUnique },
      userSession: { findUnique: findSession },
    };

    module = await Test.createTestingModule({
      providers: [
        JwtStrategy,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    strategy = module.get(JwtStrategy);
  });

  afterEach(async () => {
    await module.close();
    if (originalJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalJwtSecret;
    }
  });

  it("menggunakan identitas user dari database untuk payload valid", async () => {
    await expect(strategy.validate(validPayload)).resolves.toEqual({
      id: "user-1",
      email: "ada-database@example.com",
      sid: "session-1",
    });
    expect(findSession).toHaveBeenCalledWith({
      where: { id: "session-1" },
      select: {
        id: true,
        userId: true,
        revokedAt: true,
        expiresAt: true,
      },
    });
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: "user-1" },
      select: { id: true, email: true },
    });
  });

  it.each([
    ["missing sub", { email: "ada@example.com" }],
    ["missing email", { sub: "user-1" }],
    ["missing sid", { sub: "user-1", email: "ada@example.com" }],
    ["empty sub", { sub: "", email: "ada@example.com" }],
    ["empty email", { sub: "user-1", email: "" }],
    ["empty sid", { sub: "user-1", email: "ada@example.com", sid: "" }],
  ])("menolak payload dengan %s sebelum query database", async (_case, payload) => {
    await expect(strategy.validate(payload as JwtPayload)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(findSession).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
  });

  it.each([
    ["sub number", { ...validPayload, sub: 123 }],
    ["sub object", { ...validPayload, sub: {} }],
    ["sub null", { ...validPayload, sub: null }],
    ["email number", { ...validPayload, email: 123 }],
    ["email object", { ...validPayload, email: {} }],
    ["email null", { ...validPayload, email: null }],
    ["sid number", { ...validPayload, sid: 123 }],
    ["sid object", { ...validPayload, sid: {} }],
    ["sid null", { ...validPayload, sid: null }],
    ["sub hanya spasi", { ...validPayload, sub: "   " }],
    ["email hanya spasi", { ...validPayload, email: "   " }],
    ["sid hanya spasi", { ...validPayload, sid: "   " }],
  ])("menolak %s sebelum menjalankan query Prisma", async (_case, payload) => {
    await expect(strategy.validate(payload as JwtPayload)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(findSession).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("menolak session yang tidak ditemukan", async () => {
    findSession.mockResolvedValue(null);

    await expect(strategy.validate(validPayload)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("menolak session yang terikat ke user lain", async () => {
    findSession.mockResolvedValue({ ...session, userId: "user-2" });

    await expect(strategy.validate(validPayload)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("menolak session yang sudah dicabut", async () => {
    findSession.mockResolvedValue({
      ...session,
      revokedAt: new Date("2026-11-18T00:00:00.000Z"),
    });

    await expect(strategy.validate(validPayload)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("menolak session yang sudah kedaluwarsa", async () => {
    findSession.mockResolvedValue({
      ...session,
      expiresAt: new Date("2000-01-01T00:00:00.000Z"),
    });

    await expect(strategy.validate(validPayload)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("menolak user yang tidak ditemukan di database", async () => {
    findUnique.mockResolvedValue(null);

    await expect(strategy.validate(validPayload)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it("meneruskan error database tanpa meloloskan autentikasi", async () => {
    const error = new Error("database tidak tersedia");
    findSession.mockRejectedValue(error);

    await expect(strategy.validate(validPayload)).rejects.toBe(error);
  });

  it("meneruskan error saat mencari user tanpa meloloskan autentikasi", async () => {
    const error = new Error("database user tidak tersedia");
    findUnique.mockRejectedValue(error);

    await expect(strategy.validate(validPayload)).rejects.toBe(error);
  });

  it("throws when JWT_SECRET is unavailable", () => {
    delete process.env.JWT_SECRET;

    expect(() => new JwtStrategy(prisma as unknown as PrismaService)).toThrow(
      "JWT_SECRET is not configured",
    );
  });
});
