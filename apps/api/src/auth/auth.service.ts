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
import {
  RefreshRecoveryConfigurationError,
  decryptRefreshToken,
  encryptRefreshToken,
  hashesEqual,
  hashRefreshToken,
  recoveryAad,
  recoveryWindowMs,
} from "./refresh-recovery.js";

type RefreshOutcome =
  | { kind: "success"; accessToken: string; refreshToken: string }
  | { kind: "reuse" }
  | { kind: "invalid" };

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
    const tokenHash = hashRefreshToken(dto.refreshToken);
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
      const outcome = await this.prisma.$transaction(
        (tx) =>
          this.recoverRotation(tx, refreshTokenRecord.id, session.id),
        {
          maxWait: 5_000,
          timeout: 10_000,
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        },
      );

      return this.toRefreshResult(outcome);
    }

    if (
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= Date.now() ||
      session.refreshTokenHash !== tokenHash
    ) {
      throw new UnauthorizedException("Refresh token tidak valid");
    }

    const nextRefreshToken = randomBytes(32).toString("base64url");
    const nextTokenHash = hashRefreshToken(nextRefreshToken);
    const encryptedResult = encryptRefreshToken(
      nextRefreshToken,
      recoveryAad(session.id, refreshTokenRecord.id),
    );

    const outcome = await this.prisma.$transaction(
      async (tx) => {
        const rotatedAt = new Date();
        const markedToken = await tx.refreshToken.updateMany({
          where: { id: refreshTokenRecord.id, usedAt: null },
          data: { usedAt: rotatedAt },
        });

        if (markedToken.count !== 1) {
          return this.recoverRotation(
            tx,
            refreshTokenRecord.id,
            session.id,
          );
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
            expiresAt: new Date(
              rotatedAt.getTime() + 7 * 24 * 60 * 60 * 1000,
            ),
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

        await tx.refreshTokenRotation.create({
          data: {
            refreshTokenId: refreshTokenRecord.id,
            sessionId: session.id,
            nextTokenHash,
            ciphertext: encryptedResult.ciphertext,
            iv: encryptedResult.iv,
            authTag: encryptedResult.authTag,
            keyVersion: encryptedResult.keyVersion,
            expiresAt: new Date(
              rotatedAt.getTime() + recoveryWindowMs(),
            ),
          },
          select: { id: true },
        });

        const accessToken = await this.jwtService.signAsync({
          sub: user.id,
          email: user.email,
          sid: session.id,
        });

        return {
          kind: "success" as const,
          accessToken,
          refreshToken: nextRefreshToken,
        };
      },
      {
        maxWait: 5_000,
        timeout: 10_000,
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      },
    );

    return this.toRefreshResult(outcome);
  }

  private async recoverRotation(
    tx: Prisma.TransactionClient,
    refreshTokenId: string,
    sessionId: string,
  ): Promise<RefreshOutcome> {
    const rotation = await tx.refreshTokenRotation.findUnique({
      where: { refreshTokenId },
    });

    if (!rotation) {
      await this.revokeSession(tx, sessionId);
      return { kind: "reuse" };
    }

    if (rotation.sessionId !== sessionId) {
      await this.revokeSession(tx, sessionId);
      return { kind: "reuse" };
    }

    const session = await tx.userSession.findUnique({
      where: { id: sessionId },
      select: {
        id: true,
        userId: true,
        refreshTokenHash: true,
        revokedAt: true,
        expiresAt: true,
      },
    });

    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= Date.now()
    ) {
      return { kind: "invalid" };
    }

    if (
      rotation.expiresAt.getTime() <= Date.now() ||
      !hashesEqual(rotation.nextTokenHash, session.refreshTokenHash)
    ) {
      await this.revokeSession(tx, sessionId);
      return { kind: "reuse" };
    }

    let refreshToken: string;
    try {
      refreshToken = decryptRefreshToken(
        rotation,
        recoveryAad(sessionId, refreshTokenId),
      );
    } catch (error) {
      if (error instanceof RefreshRecoveryConfigurationError) {
        throw error;
      }

      await this.revokeSession(tx, sessionId);
      return { kind: "reuse" };
    }

    if (!hashesEqual(hashRefreshToken(refreshToken), rotation.nextTokenHash)) {
      await this.revokeSession(tx, sessionId);
      return { kind: "reuse" };
    }

    const user = await tx.user.findUnique({
      where: { id: session.userId },
      select: { id: true, email: true },
    });

    if (!user) {
      return { kind: "invalid" };
    }

    const accessToken = await this.jwtService.signAsync({
      sub: user.id,
      email: user.email,
      sid: session.id,
    });

    return { kind: "success", accessToken, refreshToken };
  }

  private async revokeSession(
    tx: Prisma.TransactionClient,
    sessionId: string,
  ): Promise<void> {
    await tx.userSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private toRefreshResult(outcome: RefreshOutcome) {
    if (outcome.kind !== "success") {
      throw new UnauthorizedException("Refresh token tidak valid");
    }

    return {
      accessToken: outcome.accessToken,
      tokenType: "Bearer" as const,
      expiresIn: 900 as const,
      refreshToken: outcome.refreshToken,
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
