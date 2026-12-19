import "server-only";

import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { decryptProviderSecret, encryptProviderSecret } from "@/lib/providers/provider-secret";
import type { H3VideoAdminConfigDTO } from "./catalog";
import { H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS } from "./prompt-assist-shared";

export const DEFAULT_H3_BASE_URL = "https://h3.example.invalid";

const CONFIG_CACHE_TTL_MS = 20_000;

type CachedH3Config = {
  expiresAt: number;
  value: ResolvedH3VideoConfig;
};

let cachedConfig: CachedH3Config | null = null;

export function clearH3VideoConfigCache() {
  cachedConfig = null;
}

export function buildR2PublicUrl(
  r2: Pick<ResolvedR2Config, "publicBaseUrl"> | null | undefined,
  key: string | null | undefined,
): string | null {
  if (!r2?.publicBaseUrl || !key) return null;
  return `${r2.publicBaseUrl.replace(/\/+$/, "")}/${key.replace(/^\/+/, "")}`;
}

export type ResolvedR2Config = {
  endpoint: string;
  bucket: string;
  publicBaseUrl: string;
  accessKeyId: string;
  secretAccessKey: string;
  source: "db" | "env";
};

export type ResolvedPromptAssistConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
};

export type ResolvedH3VideoConfig = {
  enabled: boolean;
  baseUrl: string;
  cardCode: string;
  siteDailyLimit: number;
  dailyLimitPerUser: number;
  maxActivePerUser: number;
  r2: ResolvedR2Config | null;
  dbR2SecretAccessKey?: string;
  promptAssistEnabled: boolean;
  promptAssist: ResolvedPromptAssistConfig | null;
  dbPromptAssistApiKey?: string;
  updatedAt: Date | null;
};

function normalizeBaseUrl(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_H3_BASE_URL;
  return trimmed.replace(/\/(?:api\/v1|v1)$/i, "");
}

function maskCardCode(cardCode: string): string {
  const trimmed = cardCode.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}****`;
  return `${trimmed.slice(0, 6)}••••${trimmed.slice(-4)}`;
}

async function resolveR2Config(row: {
  r2Endpoint: string;
  r2Bucket: string;
  r2PublicBaseUrl: string;
  r2AccessKeyId: string;
  r2SecretAccessKeyEncrypted: string | null;
} | null): Promise<{ r2: ResolvedR2Config | null; dbSecret: string }> {
  const env = getEnv();
  const dbEndpoint = (row?.r2Endpoint ?? "").trim().replace(/\/+$/, "");
  const dbBucket = (row?.r2Bucket ?? "").trim();
  const dbAccessKeyId = (row?.r2AccessKeyId ?? "").trim();
  const dbPublicBaseUrl = (row?.r2PublicBaseUrl ?? "").trim().replace(/\/+$/, "");
  let dbSecret = "";
  if (row?.r2SecretAccessKeyEncrypted) {
    try {
      dbSecret = await decryptProviderSecret(row.r2SecretAccessKeyEncrypted, env.AUTH_SECRET);
    } catch {
      dbSecret = "";
    }
  }

  if (dbEndpoint && dbBucket && dbAccessKeyId && dbSecret) {
    return {
      r2: {
        endpoint: dbEndpoint,
        bucket: dbBucket,
        publicBaseUrl: dbPublicBaseUrl,
        accessKeyId: dbAccessKeyId,
        secretAccessKey: dbSecret,
        source: "db",
      },
      dbSecret,
    };
  }

  const envEndpoint = env.S3_ENDPOINT.trim().replace(/\/+$/, "");
  const envBucket = env.S3_BUCKET.trim();
  const envAccessKeyId = env.S3_ACCESS_KEY_ID.trim();
  const envSecret = env.S3_SECRET_ACCESS_KEY.trim();
  const envPublicBaseUrl = env.S3_PUBLIC_BASE_URL.trim().replace(/\/+$/, "");
  if (envEndpoint && envBucket && envAccessKeyId && envSecret) {
    return {
      r2: {
        endpoint: envEndpoint,
        bucket: envBucket,
        publicBaseUrl: envPublicBaseUrl,
        accessKeyId: envAccessKeyId,
        secretAccessKey: envSecret,
        source: "env",
      },
      dbSecret,
    };
  }

  return { r2: null, dbSecret };
}

async function resolveH3VideoConfigFromRow(
  row: Awaited<ReturnType<typeof db.h3VideoConfig.findUnique>>,
): Promise<ResolvedH3VideoConfig> {
  const env = getEnv();
  let cardCode = "";
  if (row?.cardCodeEncrypted) {
    try {
      cardCode = await decryptProviderSecret(row.cardCodeEncrypted, env.AUTH_SECRET);
    } catch {
      cardCode = "";
    }
  }
  const { r2, dbSecret: dbR2SecretAccessKey } = await resolveR2Config(row);

  let promptAssistApiKey = "";
  if (row?.promptAssistApiKeyEncrypted) {
    try {
      promptAssistApiKey = await decryptProviderSecret(
        row.promptAssistApiKeyEncrypted,
        env.AUTH_SECRET,
      );
    } catch {
      promptAssistApiKey = "";
    }
  }
  const promptAssistBaseUrl = (row?.promptAssistBaseUrl ?? "").trim().replace(/\/+$/, "");
  const promptAssistModel = (row?.promptAssistModel ?? "").trim();
  const promptAssistSystemPrompt = (row?.promptAssistSystemPrompt ?? "").trim();
  const promptAssist: ResolvedPromptAssistConfig | null =
    promptAssistBaseUrl && promptAssistApiKey && promptAssistModel
      ? {
          baseUrl: promptAssistBaseUrl,
          apiKey: promptAssistApiKey,
          model: promptAssistModel,
          systemPrompt: promptAssistSystemPrompt,
        }
      : null;

  return {
    enabled: row?.enabled ?? false,
    baseUrl: normalizeBaseUrl(row?.baseUrl),
    cardCode,
    siteDailyLimit: Math.max(0, row?.siteDailyLimit ?? 0),
    dailyLimitPerUser: row?.dailyLimitPerUser ?? 0,
    maxActivePerUser: Math.max(1, row?.maxActivePerUser ?? 1),
    r2,
    dbR2SecretAccessKey,
    promptAssistEnabled: row?.promptAssistEnabled ?? false,
    promptAssist,
    dbPromptAssistApiKey: promptAssistApiKey,
    updatedAt: row?.updatedAt ?? null,
  };
}

export async function getH3VideoConfig(
  options: { bypassCache?: boolean } = {},
): Promise<ResolvedH3VideoConfig> {
  if (!options.bypassCache && cachedConfig && cachedConfig.expiresAt > Date.now()) {
    return cachedConfig.value;
  }

  const row = await db.h3VideoConfig.findUnique({ where: { scope: "default" } });
  const resolved = await resolveH3VideoConfigFromRow(row);
  cachedConfig = {
    expiresAt: Date.now() + CONFIG_CACHE_TTL_MS,
    value: resolved,
  };
  return resolved;
}

export async function getH3VideoAdminConfigDTO(): Promise<H3VideoAdminConfigDTO> {
  const row = await db.h3VideoConfig.findUnique({ where: { scope: "default" } });
  const resolved = await resolveH3VideoConfigFromRow(row);
  cachedConfig = {
    expiresAt: Date.now() + CONFIG_CACHE_TTL_MS,
    value: resolved,
  };

  return {
    enabled: resolved.enabled,
    baseUrl: resolved.baseUrl,
    hasCardCode: Boolean(resolved.cardCode),
    cardCodePreview: maskCardCode(resolved.cardCode),
    siteDailyLimit: resolved.siteDailyLimit,
    dailyLimitPerUser: resolved.dailyLimitPerUser,
    maxActivePerUser: resolved.maxActivePerUser,
    r2Endpoint: (row?.r2Endpoint ?? "").trim(),
    r2Bucket: (row?.r2Bucket ?? "").trim(),
    r2PublicBaseUrl: (row?.r2PublicBaseUrl ?? "").trim(),
    r2AccessKeyId: (row?.r2AccessKeyId ?? "").trim(),
    hasR2Secret: Boolean(resolved.dbR2SecretAccessKey),
    r2Configured: Boolean(resolved.r2),
    r2Source: resolved.r2?.source ?? "none",
    promptAssistEnabled: resolved.promptAssistEnabled,
    promptAssistBaseUrl: (row?.promptAssistBaseUrl ?? "").trim(),
    promptAssistModel: (row?.promptAssistModel ?? "").trim(),
    hasPromptAssistApiKey: Boolean(resolved.dbPromptAssistApiKey),
    promptAssistApiKeyPreview: maskCardCode(resolved.dbPromptAssistApiKey ?? ""),
    promptAssistSystemPrompt: (row?.promptAssistSystemPrompt ?? "").trim(),
    promptAssistConfigured: Boolean(resolved.promptAssist),
    updatedAt: resolved.updatedAt?.toISOString() ?? null,
  };
}

export async function isH3VideoNavVisible(userRole?: "admin" | "user" | null): Promise<boolean> {
  if (userRole === "admin") return true;
  try {
    const config = await getH3VideoConfig();
    return Boolean(config.enabled);
  } catch {
    return false;
  }
}

export async function saveH3VideoConfig(input: {
  enabled: boolean;
  baseUrl: string;
  cardCode?: string | null;
  clearCardCode?: boolean;
  siteDailyLimit?: number;
  dailyLimitPerUser: number;
  maxActivePerUser: number;
  r2Endpoint: string;
  r2Bucket: string;
  r2PublicBaseUrl: string;
  r2AccessKeyId: string;
  r2SecretAccessKey?: string | null;
  clearR2Secret?: boolean;
  promptAssistEnabled?: boolean;
  promptAssistBaseUrl?: string;
  promptAssistModel?: string;
  promptAssistApiKey?: string | null;
  clearPromptAssistApiKey?: boolean;
  promptAssistSystemPrompt?: string;
  updatedById: string;
}): Promise<H3VideoAdminConfigDTO> {
  const env = getEnv();
  const existing = await db.h3VideoConfig.findUnique({ where: { scope: "default" } });

  let cardCodeEncrypted = existing?.cardCodeEncrypted ?? null;
  if (input.clearCardCode) {
    cardCodeEncrypted = null;
  } else if (input.cardCode && input.cardCode.trim()) {
    cardCodeEncrypted = await encryptProviderSecret(input.cardCode.trim(), env.AUTH_SECRET);
  }

  let r2SecretAccessKeyEncrypted = existing?.r2SecretAccessKeyEncrypted ?? null;
  if (input.clearR2Secret) {
    r2SecretAccessKeyEncrypted = null;
  } else if (input.r2SecretAccessKey && input.r2SecretAccessKey.trim()) {
    r2SecretAccessKeyEncrypted = await encryptProviderSecret(
      input.r2SecretAccessKey.trim(),
      env.AUTH_SECRET,
    );
  }

  let promptAssistApiKeyEncrypted = existing?.promptAssistApiKeyEncrypted ?? null;
  if (input.clearPromptAssistApiKey) {
    promptAssistApiKeyEncrypted = null;
  } else if (input.promptAssistApiKey && input.promptAssistApiKey.trim()) {
    promptAssistApiKeyEncrypted = await encryptProviderSecret(
      input.promptAssistApiKey.trim(),
      env.AUTH_SECRET,
    );
  }

  const normalizedBaseUrl = normalizeBaseUrl(input.baseUrl);
  const data = {
    enabled: input.enabled,
    baseUrl: normalizedBaseUrl,
    cardCodeEncrypted,
    siteDailyLimit: Math.max(
      0,
      Math.min(100_000, Math.floor(input.siteDailyLimit ?? existing?.siteDailyLimit ?? 0)),
    ),
    dailyLimitPerUser: Math.max(0, Math.min(1000, Math.floor(input.dailyLimitPerUser))),
    maxActivePerUser: Math.max(1, Math.min(10, Math.floor(input.maxActivePerUser))),
    r2Endpoint: input.r2Endpoint.trim().replace(/\/+$/, ""),
    r2Bucket: input.r2Bucket.trim(),
    r2PublicBaseUrl: input.r2PublicBaseUrl.trim().replace(/\/+$/, ""),
    r2AccessKeyId: input.r2AccessKeyId.trim(),
    r2SecretAccessKeyEncrypted,
    promptAssistEnabled: input.promptAssistEnabled ?? existing?.promptAssistEnabled ?? false,
    promptAssistBaseUrl:
      input.promptAssistBaseUrl !== undefined
        ? input.promptAssistBaseUrl.trim().replace(/\/+$/, "")
        : (existing?.promptAssistBaseUrl ?? ""),
    promptAssistModel:
      input.promptAssistModel !== undefined
        ? input.promptAssistModel.trim()
        : (existing?.promptAssistModel ?? ""),
    promptAssistApiKeyEncrypted,
    promptAssistSystemPrompt:
      input.promptAssistSystemPrompt !== undefined
        ? input.promptAssistSystemPrompt.trim().slice(0, H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS)
        : (existing?.promptAssistSystemPrompt ?? ""),
    updatedById: input.updatedById,
  };

  await db.h3VideoConfig.upsert({
    where: { scope: "default" },
    create: {
      id: "h3_video_config_default",
      scope: "default",
      ...data,
    },
    update: data,
  });

  clearH3VideoConfigCache();
  return getH3VideoAdminConfigDTO();
}
