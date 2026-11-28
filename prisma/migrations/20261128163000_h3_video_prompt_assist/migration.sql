-- AlterTable
ALTER TABLE "H3VideoConfig"
ADD COLUMN "promptAssistEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "promptAssistBaseUrl" TEXT NOT NULL DEFAULT '',
ADD COLUMN "promptAssistApiKeyEncrypted" TEXT,
ADD COLUMN "promptAssistModel" TEXT NOT NULL DEFAULT '',
ADD COLUMN "promptAssistSystemPrompt" TEXT NOT NULL DEFAULT '';
