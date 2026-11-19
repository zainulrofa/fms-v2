import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { createHash, randomBytes } from "node:crypto";
import { LoginDto } from "./dto/login.dto.js";
import { RefreshTokenDto } from "./dto/refresh-token.dto.js";
import { Prisma } from "../generated/prisma/client.js";
import { PrismaService } from "../prisma/prisma.service.js";
import * as argon2 from "argon2";
import { RegisterDto } from "./dto/register.dto.js";

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  async register(dto: RegisterDto) {
    const email = dto.email.trim().toLowerCase();

    const existingUser = await this.prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      throw new ConflictException("Email sudah terdaftar");
    }

    const passwordHash = await argon2.hash(dto.password, {
      type: argon2.argon2id,
    });

    try {
      const user = await this.prisma.user.create({
        data: {
          name: dto.name.trim(),
          email,
          passwordHash,
        },
        select: {
          id: true,
          name: true,
          email: true,
          createdAt: true,
        },
      });

      return {
        message: "Registrasi berhasil",
        user,
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictException("Email sudah terdaftar");
      }

      throw error;
    }
  }

  async login(dto: LoginDto) {
    const email = dto.email.trim().toLowerCase();

    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      throw new UnauthorizedException("Email atau password salah");
    }

    const isPasswordValid = await argon2.verify(
      user.passwordHash,
      dto.password,
    );

    if (!isPasswordValid) {
      throw new UnauthorizedException("Email atau password salah");
    }

    const refreshToken = randomBytes(32).toString("base64url");
    const refreshTokenHash = createHash("sha256")
      .update(refreshToken)
      .digest("hex");

    const { accessToken } = await this.prisma.$transaction(async (tx) => {
      const createdAt = new Date();
      const session = await tx.userSession.create({
        data: {
          userId: user.id,
          refreshTokenHash,
          expiresAt: new Date(createdAt.getTime() + 7 * 24 * 60 * 60 * 1000),
          revokedAt: null,
          createdAt,
        },
        select: { id: true },
      });
      await tx.refreshToken.create({
        data: {
          sessionId: session.id,
          tokenHash: refreshTokenHash,
          usedAt: null,
        },
        select: { id: true },
      });

      const accessToken = await this.jwtService.signAsync({
        sub: user.id,
        email: user.email,
        sid: session.id,
      });

      return { accessToken };
    });

    return {
      message: "Login berhasil",
      accessToken,
      refreshToken,
      tokenType: "Bearer",
      expiresIn: 900,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
      },
    };
  }

  async refresh(dto: RefreshTokenDto) {
    const tokenHash = createHash("sha256").update(dto.refreshToken).digest("hex");
    const refreshTokenRecord = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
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

    if (!refreshTokenRecord) {
      throw new UnauthorizedException("Refresh token tidak valid");
    }

    const { session } = refreshTokenRecord;

    if (refreshTokenRecord.usedAt !== null) {
      const revokedAt = new Date();
      await this.prisma.$transaction(async (tx) => {
        await tx.userSession.updateMany({
          where: { id: session.id, revokedAt: null },
          data: { revokedAt },
        });
      });

      throw new UnauthorizedException("Refresh token tidak valid");
    }

    if (
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= Date.now() ||
      session.refreshTokenHash !== tokenHash
    ) {
      throw new UnauthorizedException("Refresh token tidak valid");
    }

    const nextRefreshToken = randomBytes(32).toString("base64url");
    const nextTokenHash = createHash("sha256")
      .update(nextRefreshToken)
      .digest("hex");

    const rotation = await this.prisma.$transaction(async (tx) => {
      const rotatedAt = new Date();
      const markedToken = await tx.refreshToken.updateMany({
        where: { id: refreshTokenRecord.id, usedAt: null },
        data: { usedAt: rotatedAt },
      });

      if (markedToken.count !== 1) {
        await tx.userSession.updateMany({
          where: { id: session.id, revokedAt: null },
          data: { revokedAt: rotatedAt },
        });

        return { reuseDetected: true as const };
      }

      const updatedSession = await tx.userSession.updateMany({
        where: {
          id: session.id,
          userId: session.userId,
          refreshTokenHash: tokenHash,
          revokedAt: null,
          expiresAt: { gt: rotatedAt },
        },
        data: {
          refreshTokenHash: nextTokenHash,
          expiresAt: new Date(rotatedAt.getTime() + 7 * 24 * 60 * 60 * 1000),
        },
      });

      if (updatedSession.count !== 1) {
        throw new UnauthorizedException("Refresh token tidak valid");
      }

      const user = await tx.user.findUnique({
        where: { id: session.userId },
        select: { id: true, email: true },
      });

      if (!user) {
        throw new UnauthorizedException("Refresh token tidak valid");
      }

      await tx.refreshToken.create({
        data: {
          sessionId: session.id,
          tokenHash: nextTokenHash,
          usedAt: null,
        },
        select: { id: true },
      });

      const accessToken = await this.jwtService.signAsync({
        sub: user.id,
        email: user.email,
        sid: session.id,
      });

      return { reuseDetected: false as const, accessToken };
    });

    if (rotation.reuseDetected) {
      throw new UnauthorizedException("Refresh token tidak valid");
    }

    return {
      accessToken: rotation.accessToken,
      tokenType: "Bearer",
      expiresIn: 900,
      refreshToken: nextRefreshToken,
    };
  }

  async logout(userId: string, sessionId: string) {
    await this.prisma.userSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    return { message: "Logout berhasil" };
  }
}
