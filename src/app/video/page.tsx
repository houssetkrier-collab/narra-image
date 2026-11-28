import { Film, Settings } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";

import { SiteHeader } from "@/components/marketing/site-header";
import { H3VideoStudio } from "@/components/video/h3-video-studio";
import { getPublicTurnstileConfig } from "@/lib/auth/turnstile";
import { filterAllowedH3Presets, H3_DEFAULT_PRESETS } from "@/lib/h3-video/catalog";
import { fetchH3Presets } from "@/lib/h3-video/client";
import { getH3VideoConfig } from "@/lib/h3-video/config";
import { listUserH3VideoJobs } from "@/lib/h3-video/service";
import { serializeUser } from "@/lib/prisma-mappers";
import { getCurrentUserRecord } from "@/lib/server/current-user";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "H3 视频工坊 — Narra Image",
};

export default async function VideoPage() {
  const user = await getCurrentUserRecord();
  if (!user) {
    redirect("/login");
  }

  const currentUser = serializeUser(user);
  const isAdmin = user.role === "ADMIN";
  const [config, turnstileConfig] = await Promise.all([
    getH3VideoConfig(),
    getPublicTurnstileConfig(),
  ]);

  if (!config.enabled && !isAdmin) {
    return (
      <main className="flex min-h-[100dvh] flex-col bg-[#f5efe6]">
        <SiteHeader currentUser={currentUser} showCheckIn={false} activeHref="/video" />
        <section className="flex flex-1 items-center justify-center px-6 py-16">
          <div className="studio-card flex max-w-md flex-col items-center gap-4 rounded-3xl p-8 text-center">
            <span className="flex size-14 items-center justify-center rounded-2xl bg-[#f1e5d6] text-[var(--accent)]">
              <Film className="size-7" />
            </span>
            <h1 className="text-lg font-semibold text-[var(--ink)]">H3 视频工坊暂未开放</h1>
            <p className="text-sm leading-relaxed text-[var(--ink-soft)]">
              管理员尚未开启全站视频生成功能，敬请期待或联系管理员了解开放进度。
            </p>
            <Link
              href="/create"
              className="rounded-full bg-[#5a4a3b] px-5 py-2 text-xs font-semibold text-white transition hover:bg-[var(--accent)]"
            >
              返回生图创作台
            </Link>
          </div>
        </section>
      </main>
    );
  }

  const [presetsRes, jobsData] = await Promise.all([
    fetchH3Presets(config.baseUrl, config.cardCode).catch(() => ({
      presets: H3_DEFAULT_PRESETS,
      source: "fallback" as const,
    })),
    listUserH3VideoJobs(user.id),
  ]);

  return (
    <main className="flex min-h-[100dvh] flex-col bg-[#f5efe6] lg:h-[100dvh] lg:overflow-hidden">
      <SiteHeader currentUser={currentUser} showCheckIn={false} activeHref="/video" />

      {isAdmin && (!config.cardCode || !config.enabled) ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50/90 px-4 py-2 text-xs text-amber-900">
          <span>
            {!config.cardCode
              ? "管理员提示：尚未配置 H3 卡密，当前无法提交视频任务。"
              : "管理员提示：当前前台未公开开放 /video，仅管理员可预览与测试。"}
          </span>
          <Link
            href="/admin/settings/video"
            className="inline-flex items-center gap-1 rounded-full bg-amber-800 px-3 py-1 font-semibold text-white transition hover:bg-amber-900"
          >
            <Settings className="size-3" /> 前往 H3 视频配置
          </Link>
        </div>
      ) : null}

      <section className="relative flex min-h-0 flex-1 flex-col lg:overflow-hidden">
        <H3VideoStudio
          initialJobs={jobsData.jobs}
          initialQuota={jobsData.quota}
          presets={filterAllowedH3Presets(presetsRes.presets)}
          r2Configured={jobsData.r2Configured}
          configured={Boolean(config.cardCode)}
          promptAssistAvailable={true}
          hasSitePromptAssist={Boolean(
            config.promptAssist && (config.promptAssistEnabled || isAdmin),
          )}
          turnstile={{
            isEnabled: turnstileConfig.isEnabled,
            siteKey: turnstileConfig.siteKey,
            protectGenerate: turnstileConfig.protectGenerate,
          }}
        />
      </section>
    </main>
  );
}
