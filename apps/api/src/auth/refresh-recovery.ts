import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const KEY_LENGTH = 32;
const DEFAULT_WINDOW_SECONDS = 60;
const MAX_WINDOW_SECONDS = 300;

export class RefreshRecoveryConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RefreshRecoveryConfigurationError";
  }
}

export type EncryptedRefreshToken = {
  ciphertext: Uint8Array<ArrayBuffer>;
  iv: Uint8Array<ArrayBuffer>;
  authTag: Uint8Array<ArrayBuffer>;
  keyVersion: string;
};

type RecoveryKey = {
  key: Buffer;
  version: string;
};

function decodeKey(value: string, label: string): Buffer {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new RefreshRecoveryConfigurationError(`${label} must be base64`);
  }

  const key = Buffer.from(value, "base64");
  if (key.length !== KEY_LENGTH) {
    throw new RefreshRecoveryConfigurationError(
      `${label} must decode to ${KEY_LENGTH} bytes`,
    );
  }

  return key;
}

function readKey(): RecoveryKey {
  const raw = process.env.REFRESH_RECOVERY_ENCRYPTION_KEY;
  if (!raw) {
    throw new RefreshRecoveryConfigurationError(
      "REFRESH_RECOVERY_ENCRYPTION_KEY is not configured",
    );
  }

  const version = (
    process.env.REFRESH_RECOVERY_ENCRYPTION_KEY_VERSION ?? "1"
  ).trim();
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(version)) {
    throw new RefreshRecoveryConfigurationError(
      "REFRESH_RECOVERY_ENCRYPTION_KEY_VERSION is invalid",
    );
  }

  return {
    key: decodeKey(raw.trim(), "REFRESH_RECOVERY_ENCRYPTION_KEY"),
    version,
  };
}

export function recoveryWindowMs(): number {
  const raw =
    process.env.REFRESH_RECOVERY_WINDOW_SECONDS ??
    String(DEFAULT_WINDOW_SECONDS);
  if (!/^\d+$/.test(raw)) {
    throw new RefreshRecoveryConfigurationError(
      "REFRESH_RECOVERY_WINDOW_SECONDS must be an integer",
    );
  }

  const seconds = Number(raw);
  if (seconds < 1 || seconds > MAX_WINDOW_SECONDS) {
    throw new RefreshRecoveryConfigurationError(
      `REFRESH_RECOVERY_WINDOW_SECONDS must be between 1 and ${MAX_WINDOW_SECONDS}`,
    );
  }

  return seconds * 1000;
}

export function recoveryAad(
  sessionId: string,
  refreshTokenId: string,
): string {
  return `fms-refresh-rotation:v1:${sessionId}:${refreshTokenId}`;
}

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const SHA256_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;

export function hashesEqual(left: string, right: string): boolean {
  if (
    !SHA256_HEX_PATTERN.test(left) ||
    !SHA256_HEX_PATTERN.test(right)
  ) {
    return false;
  }

  return timingSafeEqual(
    Buffer.from(left, "hex"),
    Buffer.from(right, "hex"),
  );
}

export function encryptRefreshToken(
  plaintext: string,
  aad: string,
): EncryptedRefreshToken {
  const { key, version } = readKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });

  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);

  return {
    ciphertext: Uint8Array.from(ciphertext),
    iv: Uint8Array.from(iv),
    authTag: Uint8Array.from(cipher.getAuthTag()),
    keyVersion: version,
  };
}

export function decryptRefreshToken(
  record: {
    ciphertext: Uint8Array;
    iv: Uint8Array;
    authTag: Uint8Array;
    keyVersion: string;
  },
  aad: string,
): string {
  const { key, version } = readKey();
  if (record.keyVersion !== version) {
    throw new RefreshRecoveryConfigurationError(
      `Recovery record uses key version ${record.keyVersion}, current version is ${version}`,
    );
  }

  const decipher = createDecipheriv(ALGORITHM, key, record.iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(record.authTag);

  return Buffer.concat([
    decipher.update(record.ciphertext),
    decipher.final(),
  ]).toString("utf8");
}
