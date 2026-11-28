import { redirect } from "next/navigation";

import { ApiKeyConsole } from "@/components/api/api-key-console";
import { SiteHeader } from "@/components/marketing/site-header";
import { getApiConfig, serializeApiConfig } from "@/lib/api-config";
import { serializeApiKey } from "@/lib/api-keys";
import { db } from "@/lib/db";
import { getRequestAppOrigin } from "@/lib/server/request-origin";
import { serializeUser } from "@/lib/prisma-mappers";
import { getCurrentUserRecord } from "@/lib/server/current-user";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "API — Narra Image",
  description: "创建 API Key，并通过 OpenAI 兼容接口调用 Narra Image。",
};

export default async function ApiKeysPage() {
  const user = await getCurrentUserRecord();
  if (!user) {
    redirect("/login");
  }

  const [apiKeys, apiConfig, userLimits] = await Promise.all([
    db.apiKey.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
    }),
    getApiConfig(),
    db.user.findUniqueOrThrow({
      where: { id: user.id }, select: { apiRequestsPerMinute: true, apiRequestsPerDay: true },
    }),
  ]);
  const apiBaseUrl = (await getRequestAppOrigin()).replace(/\/$/, "");

  return (
    <main className="pb-20">
      <SiteHeader currentUser={serializeUser(user)} />
      <section className="mx-auto grid max-w-7xl gap-6 px-5 pt-8 md:px-8">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-[var(--ink)] md:text-4xl">
            API 控制台
          </h1>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[var(--ink-soft)]">
            使用 API Key 在外部工具、自动化脚本和第三方客户端中调用站点内置生图渠道。调用会使用你的生图次数，并写入生成记录。
          </p>
        </div>

        <ApiKeyConsole
          apiBaseUrl={apiBaseUrl}
          apiKeys={apiKeys.map(serializeApiKey)}
          apiConfig={serializeApiConfig(apiConfig)}
          userLimits={{ requestsPerMinute: userLimits.apiRequestsPerMinute, requestsPerDay: userLimits.apiRequestsPerDay }}
        />
      </section>
    </main>
  );
}
