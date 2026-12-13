-- AlterTable
ALTER TABLE "public"."User" ADD COLUMN     "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "tempPasswordExpiresAt" TIMESTAMP(3),
ADD COLUMN     "tempPasswordHash" TEXT;

-- CreateTable
CREATE TABLE "public"."PasswordTicket" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "userId" TEXT,
    "nameMatches" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordTicket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PasswordTicket_status_createdAt_idx" ON "public"."PasswordTicket"("status", "createdAt");

-- CreateIndex
CREATE INDEX "PasswordTicket_email_idx" ON "public"."PasswordTicket"("email");

-- AddForeignKey
ALTER TABLE "public"."PasswordTicket" ADD CONSTRAINT "PasswordTicket_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

