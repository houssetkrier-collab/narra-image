import { Megaphone } from "lucide-react";
import { redirect } from "next/navigation";

import { AnnouncementForm } from "@/components/admin/announcement-form";
import { SettingsSubNav } from "@/components/admin/settings-sub-nav";
import { AdminPageHeader } from "@/components/admin/ui/admin-page-header";
import { requireAdminRecord } from "@/lib/server/current-user";
import { getSiteAnnouncementConfig } from "@/lib/server/site-announcement";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "站点公告 — 系统设置 — Narra Image",
};

export default async function AnnouncementSettingsPage() {
  try {
    await requireAdminRecord();
  } catch {
    redirect("/login");
  }

  const config = await getSiteAnnouncementConfig();

  return (
    <main className="pb-16">
      <section className="mx-auto grid max-w-7xl gap-6 px-5 pt-7 md:px-8">
        <AdminPageHeader
          eyebrow="Settings / Announcement"
          icon={Megaphone}
          title="站点公告管理"
          description="配置前台全站公告内容与展示形式，支持顶部横幅与进站弹窗自由组合，保存后立即生效。"
        />

        <SettingsSubNav currentPath="/admin/settings/announcement" />

        <AnnouncementForm initialConfig={config} />
      </section>
    </main>
  );
}
