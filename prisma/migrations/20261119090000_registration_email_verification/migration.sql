CREATE TABLE "EmailVerification" (
    "email" TEXT NOT NULL,
    "inviteCode" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EmailVerification_pkey" PRIMARY KEY ("email")
);

CREATE TABLE "EmailVerificationRequest" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EmailVerificationRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmailVerificationRequest_createdAt_idx" ON "EmailVerificationRequest"("createdAt");
CREATE INDEX "EmailVerificationRequest_email_createdAt_idx" ON "EmailVerificationRequest"("email", "createdAt");
