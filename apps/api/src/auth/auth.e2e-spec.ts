import { ValidationPipe } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test, TestingModule } from '@nestjs/testing';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import * as argon2 from 'argon2';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtStrategy } from './strategies/jwt.strategy.js';

vi.mock('argon2', async (importOriginal) => {
  const actual = await importOriginal<typeof import('argon2')>();

  return {
    ...actual,
    hash: vi.fn(),
    verify: vi.fn(),
  };
});

describe('POST /auth/login and GET /auth/profile', () => {
  const originalJwtSecret = process.env.JWT_SECRET;
  const testJwtSecret = 'auth-login-profile-test-secret';
  let app: ReturnType<TestingModule['createNestApplication']> | undefined;
  let findUnique: ReturnType<typeof vi.fn>;
  let create: ReturnType<typeof vi.fn>;
  let createSession: ReturnType<typeof vi.fn>;
  let createRefreshToken: ReturnType<typeof vi.fn>;
  let findSession: ReturnType<typeof vi.fn>;
  let findRefreshToken: ReturnType<typeof vi.fn>;
  let updateRefreshToken: ReturnType<typeof vi.fn>;
  let updateSession: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let transactionCommitted: boolean;
  let storedSession: {
    id: string;
    userId: string;
    refreshTokenHash: string;
    revokedAt: Date | null;
    expiresAt: Date;
  } | null;
  let refreshTokenRows: Map<
    string,
    { id: string; sessionId: string; tokenHash: string; usedAt: Date | null }
  >;
  let rotationRows: Map<
    string,
    {
      id: string;
      refreshTokenId: string;
      sessionId: string;
      nextTokenHash: string;
      ciphertext: Uint8Array;
      iv: Uint8Array;
      authTag: Uint8Array;
      keyVersion: string;
      expiresAt: Date;
    }
  >;
  let createRotation: ReturnType<typeof vi.fn>;
  let findRotation: ReturnType<typeof vi.fn>;

  const loginBody = {
    email: 'ADA@example.com',
    password: 'secure-password',
  };

  const user = {
    id: 'user-1',
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    passwordHash: 'stored-password-hash',
  };

  beforeEach(async () => {
    process.env.JWT_SECRET = testJwtSecret;
    process.env.REFRESH_RECOVERY_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString(
      "base64",
    );
    process.env.REFRESH_RECOVERY_ENCRYPTION_KEY_VERSION = "test";
    process.env.REFRESH_RECOVERY_WINDOW_SECONDS = "60";
    findUnique = vi.fn().mockResolvedValue(user);
    create = vi.fn();
    storedSession = {
      id: 'session-1',
      userId: 'user-1',
      refreshTokenHash: '',
      revokedAt: null,
      expiresAt: new Date('2099-01-01T00:00:00.000Z'),
    };
    refreshTokenRows = new Map();
    rotationRows = new Map();
    findRotation = vi.fn(
      ({ where }) => rotationRows.get(where.refreshTokenId) ?? null,
    );
    createRotation = vi.fn(({ data }) => {
      const rotation = {
        id: `rotation-${rotationRows.size + 1}`,
        ...data,
      };
      rotationRows.set(data.refreshTokenId, rotation);
      return { id: rotation.id };
    });
    let nextRefreshTokenId = 0;
    createSession = vi.fn(({ data }) => {
      storedSession = {
        id: 'session-1',
        userId: data.userId,
        refreshTokenHash: data.refreshTokenHash,
        revokedAt: data.revokedAt,
        expiresAt: data.expiresAt,
      };
      return { id: storedSession.id };
    });
    createRefreshToken = vi.fn(({ data }) => {
      nextRefreshTokenId += 1;
      const id = `refresh-token-${nextRefreshTokenId}`;
      refreshTokenRows.set(data.tokenHash, {
        id,
        sessionId: data.sessionId,
        tokenHash: data.tokenHash,
        usedAt: data.usedAt,
      });
      return { id };
    });
    findSession = vi.fn(({ where }) =>
      storedSession?.id === where.id ? { ...storedSession } : null,
    );
    findRefreshToken = vi.fn(({ where }) => {
      const record = refreshTokenRows.get(where.tokenHash);
      if (!record || !storedSession) {
        return null;
      }
      return {
        id: record.id,
        usedAt: record.usedAt,
        session: { ...storedSession },
      };
    });
    updateRefreshToken = vi.fn(({ where, data }) => {
      const record = [...refreshTokenRows.values()].find(
        (row) => row.id === where.id,
      );
      if (!record || (where.usedAt === null && record.usedAt !== null)) {
        return { count: 0 };
      }
      record.usedAt = data.usedAt;
      return { count: 1 };
    });
    updateSession = vi.fn(({ where, data }) => {
      if (
        !storedSession ||
        storedSession.id !== where.id ||
        (where.revokedAt === null && storedSession.revokedAt !== null) ||
        (where.userId && storedSession.userId !== where.userId) ||
        (where.refreshTokenHash &&
          storedSession.refreshTokenHash !== where.refreshTokenHash) ||
        (where.expiresAt?.gt &&
          storedSession.expiresAt.getTime() <= where.expiresAt.gt.getTime())
      ) {
        return { count: 0 };
      }
      storedSession = { ...storedSession, ...data };
      return { count: 1 };
    });
    const transactionClient = {
      userSession: {
        create: createSession,
        updateMany: updateSession,
        findUnique: findSession,
      },
      refreshToken: {
        create: createRefreshToken,
        updateMany: updateRefreshToken,
      },
      refreshTokenRotation: {
        create: createRotation,
        findUnique: findRotation,
      },
      user: { findUnique },
    };
    transactionCommitted = false;
    transaction = vi.fn(
      async (operation: (client: typeof transactionClient) => Promise<unknown>) => {
        const result = await operation(transactionClient);
        transactionCommitted = true;
        return result;
      },
    );
    vi.mocked(argon2.hash).mockReset();
    vi.mocked(argon2.verify).mockReset().mockResolvedValue(true);

    const module: TestingModule = await Test.createTestingModule({
      imports: [
        PassportModule,
        JwtModule.register({
          global: true,
          secret: testJwtSecret,
          signOptions: { expiresIn: '15m' },
        }),
      ],
      controllers: [AuthController],
      providers: [
        AuthService,
        JwtStrategy,
        {
          provide: PrismaService,
          useValue: {
            user: { findUnique, create },
            userSession: { findUnique: findSession, updateMany: updateSession },
            refreshToken: { findUnique: findRefreshToken },
            $transaction: transaction,
          },
        },
      ],
    }).compile();

    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
    if (originalJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalJwtSecret;
    }
  });

  it('logs in with HTTP 201, a real JWT, and public user fields', async () => {
    const response = await request(app!.getHttpServer() as App)
      .post('/auth/login')
      .send(loginBody)
      .expect(201);

    expect(findUnique).toHaveBeenCalledWith({
      where: { email: 'ada@example.com' },
    });
    expect(argon2.verify).toHaveBeenCalledWith(
      'stored-password-hash',
      'secure-password',
    );
    expect(response.body).toMatchObject({
      message: 'Login berhasil',
      tokenType: 'Bearer',
      expiresIn: 900,
      user: { id: 'user-1', name: 'Ada Lovelace', email: 'ada@example.com' },
    });
    expect(typeof response.body.accessToken).toBe('string');
    expect(response.body.accessToken.length).toBeGreaterThan(0);
    expect(typeof response.body.refreshToken).toBe('string');
    expect(response.body.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const refreshTokenHash = createHash('sha256')
      .update(response.body.refreshToken)
      .digest('hex');
    const sessionCreateArgs = createSession.mock.calls[0][0];
    const refreshTokenCreateArgs = createRefreshToken.mock.calls[0][0];
    expect(createSession).toHaveBeenCalledOnce();
    expect(createRefreshToken).toHaveBeenCalledOnce();
    expect(sessionCreateArgs.data.refreshTokenHash).toBe(refreshTokenHash);
    expect(sessionCreateArgs.data.refreshTokenHash).not.toBe(
      response.body.refreshToken,
    );
    expect(sessionCreateArgs.data.userId).toBe('user-1');
    expect(sessionCreateArgs.data.revokedAt).toBeNull();
    expect(sessionCreateArgs.data.expiresAt.getTime()).toBe(
      sessionCreateArgs.data.createdAt.getTime() + 7 * 24 * 60 * 60 * 1000,
    );
    expect(refreshTokenCreateArgs).toEqual({
      data: {
        sessionId: 'session-1',
        tokenHash: refreshTokenHash,
        usedAt: null,
      },
      select: { id: true },
    });
    const tokenPayload = await app!.get(JwtService).verifyAsync(
      response.body.accessToken,
    );
    expect(tokenPayload).toMatchObject({
      sub: 'user-1',
      email: 'ada@example.com',
      sid: 'session-1',
    });
    expect(response.body).not.toHaveProperty('refreshTokenHash');
    expect(response.body).not.toHaveProperty('session');
    expect(response.body).not.toHaveProperty('passwordHash');
    expect(response.body.user).not.toHaveProperty('passwordHash');
  });

  it('returns HTTP 401 when the email is not found without verifying a password', async () => {
    findUnique.mockResolvedValue(null);

    const response = await request(app!.getHttpServer() as App)
      .post('/auth/login')
      .send(loginBody)
      .expect(401);

    expect(argon2.verify).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
    expect(response.body.message).toBe('Email atau password salah');
  });

  it('returns a non-disclosing HTTP 401 response for an incorrect password', async () => {
    vi.mocked(argon2.verify).mockResolvedValue(false);

    const response = await request(app!.getHttpServer() as App)
      .post('/auth/login')
      .send(loginBody)
      .expect(401);

    expect(response.body.message).toBe('Email atau password salah');
    expect(JSON.stringify(response.body)).not.toContain('ada@example.com');
    expect(createSession).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid email', { ...loginBody, email: 'invalid-email' }],
    ['empty password', { ...loginBody, password: '' }],
  ])('rejects %s with HTTP 400', async (_case, body) => {
    await request(app!.getHttpServer() as App)
      .post('/auth/login')
      .send(body)
      .expect(400);

    expect(findUnique).not.toHaveBeenCalled();
    expect(argon2.verify).not.toHaveBeenCalled();
  });

  it('menolak body refresh yang kosong, bukan string, atau memiliki field tambahan', async () => {
    const invalidBodies = [
      {},
      { refreshToken: '' },
      { refreshToken: '   ' },
      { refreshToken: 123 },
      { refreshToken: 'token', extra: true },
    ];

    for (const body of invalidBodies) {
      await request(app!.getHttpServer() as App)
        .post('/auth/refresh')
        .send(body)
        .expect(400);
    }

    expect(findRefreshToken).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('merotasi refresh token, memperpanjang session, dan menerbitkan access token baru', async () => {
    const loginResponse = await request(app!.getHttpServer() as App)
      .post('/auth/login')
      .send(loginBody)
      .expect(201);
    const oldRefreshToken = loginResponse.body.refreshToken;
    const oldTokenHash = createHash('sha256').update(oldRefreshToken).digest('hex');

    const response = await request(app!.getHttpServer() as App)
      .post('/auth/refresh')
      .send({ refreshToken: oldRefreshToken })
      .expect(201);

    const newTokenHash = createHash('sha256')
      .update(response.body.refreshToken)
      .digest('hex');
    const oldRecord = refreshTokenRows.get(oldTokenHash);
    const newRecord = refreshTokenRows.get(newTokenHash);
    const updateSessionArgs = updateSession.mock.calls.find(
      ([args]) => args.data.refreshTokenHash === newTokenHash,
    )?.[0];

    expect(response.body).toMatchObject({
      tokenType: 'Bearer',
      expiresIn: 900,
    });
    expect(response.body.accessToken).toEqual(expect.any(String));
    expect(response.body.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(response.body.refreshToken).not.toBe(oldRefreshToken);
    expect(oldRecord?.usedAt).toBeInstanceOf(Date);
    expect(newRecord).toMatchObject({
      id: expect.any(String),
      sessionId: 'session-1',
      tokenHash: newTokenHash,
      usedAt: null,
    });
    expect(storedSession?.id).toBe('session-1');
    expect(storedSession?.refreshTokenHash).toBe(newTokenHash);
    expect(updateSessionArgs.data.expiresAt.getTime()).toBe(
      oldRecord!.usedAt!.getTime() + 7 * 24 * 60 * 60 * 1000,
    );
    expect(response.body).not.toHaveProperty('refreshTokenHash');
    expect(response.body).not.toHaveProperty('session');
    expect(response.body).not.toHaveProperty('userSession');

    const payload = await app!.get(JwtService).verifyAsync(response.body.accessToken);
    expect(payload).toMatchObject({
      sub: 'user-1',
      email: 'ada@example.com',
      sid: 'session-1',
    });
    expect(payload.exp - payload.iat).toBe(900);

    await request(app!.getHttpServer() as App)
      .get('/auth/profile')
      .set('Authorization', `Bearer ${response.body.accessToken}`)
      .expect(200);
  });

  it('menolak token yang tidak ditemukan', async () => {
    await request(app!.getHttpServer() as App)
      .post('/auth/refresh')
      .send({ refreshToken: 'token-tidak-terdaftar' })
      .expect(401);

    expect(findRefreshToken).toHaveBeenCalledOnce();
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['session sudah dicabut', (sessionState) => ({ ...sessionState, revokedAt: new Date() })],
    ['session kedaluwarsa', (sessionState) => ({ ...sessionState, expiresAt: new Date('2000-01-01T00:00:00.000Z') })],
    ['hash aktif tidak cocok', (sessionState) => ({ ...sessionState, refreshTokenHash: 'hash-berbeda' })],
  ])('menolak refresh ketika %s', async (_case, changeSession) => {
    const loginResponse = await request(app!.getHttpServer() as App)
      .post('/auth/login')
      .send(loginBody)
      .expect(201);
    storedSession = changeSession({ ...storedSession! });

    await request(app!.getHttpServer() as App)
      .post('/auth/refresh')
      .send({ refreshToken: loginResponse.body.refreshToken })
      .expect(401);

    expect(updateRefreshToken).not.toHaveBeenCalled();
    expect(createRefreshToken).toHaveBeenCalledOnce();
  });

  it('mengembalikan hasil rotasi yang sama untuk retry dalam window, lalu mencabut session pada reuse operasi lain', async () => {
    const loginResponse = await request(app!.getHttpServer() as App)
      .post('/auth/login')
      .send(loginBody)
      .expect(201);
    const originalRefreshToken = loginResponse.body.refreshToken;

    const firstRefresh = await request(app!.getHttpServer() as App)
      .post('/auth/refresh')
      .send({ refreshToken: originalRefreshToken })
      .expect(201);
    const firstNewToken = firstRefresh.body.refreshToken;
    const originalTokenId = refreshTokenRows.get(
      createHash('sha256').update(originalRefreshToken).digest('hex'),
    )!.id;
    expect(rotationRows.get(originalTokenId)).toBeDefined();
    expect(refreshTokenRows.get(
      createHash('sha256').update(originalRefreshToken).digest('hex'),
    )?.usedAt).toBeInstanceOf(Date);

    const retry = await request(app!.getHttpServer() as App)
      .post('/auth/refresh')
      .send({ refreshToken: originalRefreshToken })
      .expect(201);
    expect(retry.body.refreshToken).toBe(firstNewToken);
    expect(storedSession?.revokedAt).toBeNull();
    expect(rotationRows.size).toBe(1);

    await request(app!.getHttpServer() as App)
      .post('/auth/refresh')
      .send({ refreshToken: firstNewToken })
      .expect(201);

    await request(app!.getHttpServer() as App)
      .post('/auth/refresh')
      .send({ refreshToken: originalRefreshToken })
      .expect(401);

    expect(storedSession?.revokedAt).toBeInstanceOf(Date);
    expect(transactionCommitted).toBe(true);
    await request(app!.getHttpServer() as App)
      .get('/auth/profile')
      .set('Authorization', `Bearer ${firstRefresh.body.accessToken}`)
      .expect(401);
  });

  it('mencabut session ketika retry terjadi setelah recovery window kedaluwarsa', async () => {
    const loginResponse = await request(app!.getHttpServer() as App)
      .post('/auth/login')
      .send(loginBody)
      .expect(201);
    const originalRefreshToken = loginResponse.body.refreshToken;

    await request(app!.getHttpServer() as App)
      .post('/auth/refresh')
      .send({ refreshToken: originalRefreshToken })
      .expect(201);

    const originalTokenId = refreshTokenRows.get(
      createHash('sha256').update(originalRefreshToken).digest('hex'),
    )!.id;
    rotationRows.get(originalTokenId)!.expiresAt = new Date(Date.now() - 1);

    await request(app!.getHttpServer() as App)
      .post('/auth/refresh')
      .send({ refreshToken: originalRefreshToken })
      .expect(401);

    expect(storedSession?.revokedAt).toBeInstanceOf(Date);
    expect(transactionCommitted).toBe(true);
  });

  it('mengembalikan hasil yang sama untuk dua refresh bersamaan tanpa mencabut session', async () => {
    const loginResponse = await request(app!.getHttpServer() as App)
      .post('/auth/login')
      .send(loginBody)
      .expect(201);
    const refreshToken = loginResponse.body.refreshToken;
    let lookupCount = 0;
    let releaseLookups!: () => void;
    const bothLookupsReady = new Promise<void>((resolve) => {
      releaseLookups = resolve;
    });

    findRefreshToken.mockImplementation(async ({ where }) => {
      const record = refreshTokenRows.get(where.tokenHash);
      const snapshot = record && storedSession
        ? { id: record.id, usedAt: record.usedAt, session: { ...storedSession } }
        : null;
      lookupCount += 1;
      if (lookupCount === 2) {
        releaseLookups();
      }
      await bothLookupsReady;
      return snapshot;
    });

    let claimed = false;
    updateRefreshToken.mockImplementation(({ where, data }) => {
      const record = [...refreshTokenRows.values()].find(
        (row) => row.id === where.id,
      );
      if (!record || claimed || (where.usedAt === null && record.usedAt !== null)) {
        return { count: 0 };
      }
      claimed = true;
      record.usedAt = data.usedAt;
      return { count: 1 };
    });

    let releaseRotation!: () => void;
    const rotationCreated = new Promise<void>((resolve) => {
      releaseRotation = resolve;
    });
    createRotation.mockImplementation(({ data }) => {
      const rotation = {
        id: `rotation-${rotationRows.size + 1}`,
        ...data,
      };
      rotationRows.set(data.refreshTokenId, rotation);
      releaseRotation();
      return { id: rotation.id };
    });
    findRotation.mockImplementation(async ({ where }) => {
      await rotationCreated;
      return rotationRows.get(where.refreshTokenId) ?? null;
    });

    const responses = await Promise.all([
      request(app!.getHttpServer() as App)
        .post('/auth/refresh')
        .send({ refreshToken }),
      request(app!.getHttpServer() as App)
        .post('/auth/refresh')
        .send({ refreshToken }),
    ]);

    expect(responses.map(({ status }) => status)).toEqual([201, 201]);
    expect(new Set(responses.map(({ body }) => body.refreshToken)).size).toBe(1);
    expect(storedSession?.revokedAt).toBeNull();
    expect(createRefreshToken).toHaveBeenCalledTimes(2);
    expect(createRotation).toHaveBeenCalledOnce();
    expect(rotationRows.size).toBe(1);
    expect(transaction).toHaveBeenCalledTimes(3);

    await request(app!.getHttpServer() as App)
      .get('/auth/profile')
      .set('Authorization', `Bearer ${responses[0].body.accessToken}`)
      .expect(200);
  });

  it('returns profile from a real bearer token obtained through login', async () => {
    const loginResponse = await request(app!.getHttpServer() as App)
      .post('/auth/login')
      .send(loginBody)
      .expect(201);

    const profileResponse = await request(app!.getHttpServer() as App)
      .get('/auth/profile')
      .set('Authorization', `Bearer ${loginResponse.body.accessToken}`)
      .expect(200);

    expect(profileResponse.body).toEqual({
      message: 'Profile berhasil diambil',
      user: { id: 'user-1', email: 'ada@example.com' },
    });
    expect(findSession).toHaveBeenCalledWith({
      where: { id: 'session-1' },
      select: {
        id: true,
        userId: true,
        revokedAt: true,
        expiresAt: true,
      },
    });
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      select: { id: true, email: true },
    });
    expect(profileResponse.body).not.toHaveProperty('passwordHash');
  });

  it('mencabut session saat logout dan menolak access serta refresh token session itu', async () => {
    const loginResponse = await request(app!.getHttpServer() as App)
      .post('/auth/login')
      .send(loginBody)
      .expect(201);

    const logoutResponse = await request(app!.getHttpServer() as App)
      .post('/auth/logout')
      .set('Authorization', `Bearer ${loginResponse.body.accessToken}`)
      .expect(201);

    expect(logoutResponse.body).toEqual({ message: 'Logout berhasil' });
    expect(storedSession?.revokedAt).toBeInstanceOf(Date);
    expect(updateSession).toHaveBeenCalledWith({
      where: { id: 'session-1', userId: 'user-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });

    await request(app!.getHttpServer() as App)
      .get('/auth/profile')
      .set('Authorization', `Bearer ${loginResponse.body.accessToken}`)
      .expect(401);
    await request(app!.getHttpServer() as App)
      .post('/auth/refresh')
      .send({ refreshToken: loginResponse.body.refreshToken })
      .expect(401);

    expect(createRefreshToken).toHaveBeenCalledOnce();
  });

  it('hanya mencabut session yang digunakan saat logout', async () => {
    const loginPertama = await request(app!.getHttpServer() as App)
      .post('/auth/login')
      .send(loginBody)
      .expect(201);
    const sessionPertama = { ...storedSession! };
    const sessions = new Map([
      [sessionPertama.id, sessionPertama],
      [
        'session-user-lain',
        {
          id: 'session-user-lain',
          userId: 'user-lain',
          refreshTokenHash: 'hash-session-user-lain',
          revokedAt: null,
          expiresAt: new Date('2099-01-01T00:00:00.000Z'),
        },
      ],
    ]);

    findSession.mockImplementation(({ where }) => {
      const session = sessions.get(where.id);
      return session ? { ...session } : null;
    });
    findRefreshToken.mockImplementation(({ where }) => {
      const record = refreshTokenRows.get(where.tokenHash);
      const session = record ? sessions.get(record.sessionId) : null;
      return record && session
        ? { id: record.id, usedAt: record.usedAt, session: { ...session } }
        : null;
    });
    updateSession.mockImplementation(({ where, data }) => {
      const session = sessions.get(where.id);
      if (
        !session ||
        (where.userId && session.userId !== where.userId) ||
        (where.revokedAt === null && session.revokedAt !== null) ||
        (where.refreshTokenHash &&
          session.refreshTokenHash !== where.refreshTokenHash) ||
        (where.expiresAt?.gt &&
          session.expiresAt.getTime() <= where.expiresAt.gt.getTime())
      ) {
        return { count: 0 };
      }
      sessions.set(where.id, { ...session, ...data });
      return { count: 1 };
    });
    createSession.mockImplementation(({ data }) => {
      sessions.set('session-2', {
        id: 'session-2',
        userId: data.userId,
        refreshTokenHash: data.refreshTokenHash,
        revokedAt: data.revokedAt,
        expiresAt: data.expiresAt,
      });
      return { id: 'session-2' };
    });

    const loginKedua = await request(app!.getHttpServer() as App)
      .post('/auth/login')
      .send(loginBody)
      .expect(201);
    const hashRefreshKedua = createHash('sha256')
      .update(loginKedua.body.refreshToken)
      .digest('hex');
    expect(refreshTokenRows.get(hashRefreshKedua)?.sessionId).toBe('session-2');

    await request(app!.getHttpServer() as App)
      .post('/auth/logout')
      .set('Authorization', `Bearer ${loginPertama.body.accessToken}`)
      .expect(201);

    expect(sessions.get('session-1')?.revokedAt).toBeInstanceOf(Date);
    expect(sessions.get('session-2')?.revokedAt).toBeNull();
    expect(sessions.get('session-user-lain')?.revokedAt).toBeNull();

    await request(app!.getHttpServer() as App)
      .get('/auth/profile')
      .set('Authorization', `Bearer ${loginPertama.body.accessToken}`)
      .expect(401);
    await request(app!.getHttpServer() as App)
      .post('/auth/refresh')
      .send({ refreshToken: loginPertama.body.refreshToken })
      .expect(401);

    await request(app!.getHttpServer() as App)
      .post('/auth/refresh')
      .send({ refreshToken: loginKedua.body.refreshToken })
      .expect(201);
    await request(app!.getHttpServer() as App)
      .get('/auth/profile')
      .set('Authorization', `Bearer ${loginKedua.body.accessToken}`)
      .expect(200);

    expect(sessions.get('session-2')?.revokedAt).toBeNull();
    expect(sessions.get('session-user-lain')?.revokedAt).toBeNull();
  });

  it('menerima dua permintaan logout bersamaan secara idempoten', async () => {
    const loginResponse = await request(app!.getHttpServer() as App)
      .post('/auth/login')
      .send(loginBody)
      .expect(201);
    let lookupCount = 0;
    let releaseLookups!: () => void;
    const bothLookupsReady = new Promise<void>((resolve) => {
      releaseLookups = resolve;
    });
    findSession.mockImplementation(async ({ where }) => {
      const snapshot = storedSession?.id === where.id ? { ...storedSession } : null;
      lookupCount += 1;
      if (lookupCount === 2) {
        releaseLookups();
      }
      await bothLookupsReady;
      return snapshot;
    });

    const responses = await Promise.all([
      request(app!.getHttpServer() as App)
        .post('/auth/logout')
        .set('Authorization', `Bearer ${loginResponse.body.accessToken}`),
      request(app!.getHttpServer() as App)
        .post('/auth/logout')
        .set('Authorization', `Bearer ${loginResponse.body.accessToken}`),
    ]);

    expect(responses.map(({ status }) => status)).toEqual([201, 201]);
    expect(responses.map(({ body }) => body)).toEqual([
      { message: 'Logout berhasil' },
      { message: 'Logout berhasil' },
    ]);
    expect(updateSession).toHaveBeenCalledTimes(2);
    expect(storedSession?.revokedAt).toBeInstanceOf(Date);
  });

  it('menolak logout tanpa bearer token atau dengan token tidak valid', async () => {
    await request(app!.getHttpServer() as App)
      .post('/auth/logout')
      .expect(401);
    await request(app!.getHttpServer() as App)
      .post('/auth/logout')
      .set('Authorization', 'Bearer token-tidak-valid')
      .expect(401);

    expect(updateSession).not.toHaveBeenCalled();
  });

  it('menolak logout dengan access token kedaluwarsa', async () => {
    const expiredToken = await app!.get(JwtService).signAsync(
      { sub: 'user-1', email: 'ada@example.com', sid: 'session-1' },
      { expiresIn: -1 },
    );

    await request(app!.getHttpServer() as App)
      .post('/auth/logout')
      .set('Authorization', `Bearer ${expiredToken}`)
      .expect(401);

    expect(updateSession).not.toHaveBeenCalled();
  });

  it.each([
    ['tidak ditemukan', null],
    [
      'terikat ke user lain',
      {
        id: 'session-1',
        userId: 'user-2',
        revokedAt: null,
        expiresAt: new Date('2099-01-01T00:00:00.000Z'),
      },
    ],
    [
      'sudah dicabut',
      {
        id: 'session-1',
        userId: 'user-1',
        revokedAt: new Date('2026-11-18T00:00:00.000Z'),
        expiresAt: new Date('2099-01-01T00:00:00.000Z'),
      },
    ],
    [
      'kedaluwarsa',
      {
        id: 'session-1',
        userId: 'user-1',
        revokedAt: null,
        expiresAt: new Date('2000-01-01T00:00:00.000Z'),
      },
    ],
  ])('menolak profile jika session %s', async (_case, sessionRecord) => {
    const loginResponse = await request(app!.getHttpServer() as App)
      .post('/auth/login')
      .send(loginBody)
      .expect(201);
    findSession.mockResolvedValue(sessionRecord);

    await request(app!.getHttpServer() as App)
      .get('/auth/profile')
      .set('Authorization', `Bearer ${loginResponse.body.accessToken}`)
      .expect(401);
  });

  it('returns HTTP 401 when the JWT user no longer exists', async () => {
    const token = await app!.get(JwtService).signAsync({
      sub: 'user-1',
      email: 'ada@example.com',
      sid: 'session-1',
    });
    findUnique.mockResolvedValue(null);

    await request(app!.getHttpServer() as App)
      .get('/auth/profile')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);

    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      select: { id: true, email: true },
    });
  });

  it('rejects profile requests without a bearer token', async () => {
    await request(app!.getHttpServer() as App)
      .get('/auth/profile')
      .expect(401);
  });

  it('rejects profile requests with an invalid token', async () => {
    await request(app!.getHttpServer() as App)
      .get('/auth/profile')
      .set('Authorization', 'Bearer invalid-token')
      .expect(401);
  });

  it('rejects a correctly formatted token with an invalid signature', async () => {
    const token = await app!.get(JwtService).signAsync({
      sub: 'user-1',
      email: 'ada@example.com',
    });
    const [header, payload, signature] = token.split('.');
    const invalidSignatureToken = `${header}.${payload}.${signature === 'a' ? 'b' : 'a'}`;

    await request(app!.getHttpServer() as App)
      .get('/auth/profile')
      .set('Authorization', `Bearer ${invalidSignatureToken}`)
      .expect(401);
  });

  it('rejects an expired JWT', async () => {
    const expiredToken = await app!.get(JwtService).signAsync(
      { sub: 'user-1', email: 'ada@example.com' },
      { expiresIn: -1 },
    );

    await request(app!.getHttpServer() as App)
      .get('/auth/profile')
      .set('Authorization', `Bearer ${expiredToken}`)
      .expect(401);
  });
});

describe('POST /auth/register', () => {
  const originalJwtSecret = process.env.JWT_SECRET;
  let app: ReturnType<TestingModule['createNestApplication']> | undefined;
  let findUnique: ReturnType<typeof vi.fn>;
  let create: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    process.env.JWT_SECRET = 'auth-e2e-test-secret';
    findUnique = vi.fn().mockResolvedValue(null);
    create = vi.fn().mockResolvedValue({
      id: 'user-1',
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      createdAt: new Date('2025-01-01T00:00:00.000Z'),
    });
    vi.mocked(argon2.hash).mockReset().mockResolvedValue('hashed-password');
    vi.mocked(argon2.verify).mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        AuthService,
        {
          provide: PrismaService,
          useValue: { user: { findUnique, create } },
        },
        {
          provide: JwtService,
          useValue: { signAsync: vi.fn() },
        },
      ],
    }).compile();

    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
    if (originalJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalJwtSecret;
    }
  });

  const validBody = {
    name: '  Ada Lovelace  ',
    email: 'ADA@example.com',
    password: 'secure-password',
  };

  it('registers successfully with HTTP 201 and does not expose passwordHash', async () => {
    const response = await request(app!.getHttpServer() as App)
      .post('/auth/register')
      .send(validBody)
      .expect(201);

    expect(response.body).toEqual({
      message: 'Registrasi berhasil',
      user: {
        id: 'user-1',
        name: 'Ada Lovelace',
        email: 'ada@example.com',
        createdAt: '2025-01-01T00:00:00.000Z',
      },
    });
    expect(response.body).not.toHaveProperty('passwordHash');
    expect(response.body.user).not.toHaveProperty('passwordHash');
    expect(findUnique).toHaveBeenCalledWith({
      where: { email: 'ada@example.com' },
    });
    expect(create).toHaveBeenCalledWith({
      data: {
        name: 'Ada Lovelace',
        email: 'ada@example.com',
        passwordHash: 'hashed-password',
      },
      select: { id: true, name: true, email: true, createdAt: true },
    });
  });

  it('returns HTTP 409 when the email already exists', async () => {
    findUnique.mockResolvedValue({ id: 'existing-user' });

    await request(app!.getHttpServer() as App)
      .post('/auth/register')
      .send(validBody)
      .expect(409);

    expect(argon2.hash).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ['empty name', { ...validBody, name: '' }],
    ['invalid email', { ...validBody, email: 'invalid-email' }],
    ['short password', { ...validBody, password: 'short' }],
    ['long password', { ...validBody, password: 'p'.repeat(129) }],
    ['unknown field', { ...validBody, extra: 'not-allowed' }],
  ])('rejects %s with HTTP 400', async (_case, body) => {
    await request(app!.getHttpServer() as App)
      .post('/auth/register')
      .send(body)
      .expect(400);

    expect(findUnique).not.toHaveBeenCalled();
    expect(argon2.hash).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});
