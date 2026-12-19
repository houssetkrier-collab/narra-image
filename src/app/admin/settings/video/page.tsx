import { Film } from "lucide-react";
import { redirect } from "next/navigation";

import { H3VideoConfigForm } from "@/components/admin/h3-video-config-form";
import { SettingsSubNav } from "@/components/admin/settings-sub-nav";
import { AdminPageHeader } from "@/components/admin/ui/admin-page-header";
import { db } from "@/lib/db";
import { beijingDayStart } from "@/lib/generation/daily-image-quota";
import { getH3VideoAdminConfigDTO } from "@/lib/h3-video/config";
import { getTodaySiteDailyVideoUsed } from "@/lib/h3-video/quota";
import { requireAdminRecord } from "@/lib/server/current-user";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "H3 视频配置 — 系统设置 — Narra Image",
};

export default async function AdminVideoSettingsPage() {
  try {
    await requireAdminRecord();
  } catch {
    redirect("/login");
  }

  const dayStart = beijingDayStart();
  const [config, totalJobs, todayJobs, todaySiteDailyUsed, activeJobs, r2PersistedJobs, failedJobs] =
    await Promise.all([
      getH3VideoAdminConfigDTO(),
      db.h3VideoJob.count(),
      db.h3VideoJob.count({ where: { createdAt: { gte: dayStart } } }),
      getTodaySiteDailyVideoUsed(),
      db.h3VideoJob.count({
        where: { status: { in: ["submitting", "pending", "running", "persisting"] } },
      }),
      db.h3VideoJob.count({ where: { storageBackend: "r2" } }),
      db.h3VideoJob.count({ where: { status: "failed" } }),
    ]);

  return (
    <main className="pb-16">
      <section className="mx-auto grid max-w-7xl gap-6 px-5 pt-7 md:px-8">
        <AdminPageHeader
          eyebrow="Settings / H3 Video"
          icon={Film}
          title="H3 视频通道与 R2 存储配置"
          description="配置 MiniMax H3 服务地址与卡密、独立每日视频次数、单人并发上限与 Cloudflare R2 长期存储。"
        />

        <SettingsSubNav currentPath="/admin/settings/video" />

        <H3VideoConfigForm
          initialConfig={config}
          initialStats={{
            activeJobs,
            failedJobs,
            r2PersistedJobs,
            todayJobs,
            todaySiteDailyUsed,
            totalJobs,
          }}
        />
      </section>
    </main>
  );
}
