-- CreateTable
CREATE TABLE "RefreshTokenRotation" (
    "id" UUID NOT NULL,
    "refreshTokenId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "nextTokenHash" TEXT NOT NULL,
    "ciphertext" BYTEA NOT NULL,
    "iv" BYTEA NOT NULL,
    "authTag" BYTEA NOT NULL,
    "keyVersion" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefreshTokenRotation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RefreshTokenRotation_refreshTokenId_key" ON "RefreshTokenRotation"("refreshTokenId");

-- CreateIndex
CREATE INDEX "RefreshTokenRotation_sessionId_idx" ON "RefreshTokenRotation"("sessionId");

-- CreateIndex
CREATE INDEX "RefreshTokenRotation_expiresAt_idx" ON "RefreshTokenRotation"("expiresAt");

-- AddForeignKey
ALTER TABLE "RefreshTokenRotation" ADD CONSTRAINT "RefreshTokenRotation_refreshTokenId_fkey" FOREIGN KEY ("refreshTokenId") REFERENCES "RefreshToken"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefreshTokenRotation" ADD CONSTRAINT "RefreshTokenRotation_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "UserSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
