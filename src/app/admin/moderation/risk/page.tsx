import { ShieldCheck } from "lucide-react";
import { redirect } from "next/navigation";
import { ModerationNavTabs } from "@/components/admin/moderation/moderation-nav-tabs";
import { RiskControlCenter } from "@/components/admin/risk/risk-control-center";
import { AdminPageHeader } from "@/components/admin/ui/admin-page-header";
import { db } from "@/lib/db";
import { getRiskOverview } from "@/lib/risk/actions";
import { requireAdminRecord } from "@/lib/server/current-user";

export const dynamic = "force-dynamic";

export default async function AdminRiskPage() {
  let admin;
  try { admin = await requireAdminRecord(); } catch { redirect("/login"); }
  const [overview, totalReviewsCount] = await Promise.all([
    getRiskOverview(), db.contentReview.count().catch(() => 0),
  ]);
  return (
    <main className="pb-16">
      <section className="mx-auto grid max-w-7xl gap-6 px-5 pt-7 md:px-8">
        <AdminPageHeader eyebrow="Moderation / Risk" icon={ShieldCheck} title="风控引擎与处置中心"
          description="查看风险信号与自动处置，管理账号冷却、白名单和风控策略。每次人工操作都会留存审计记录。" />
        <ModerationNavTabs activePath="/admin/moderation/risk" totalReviewsCount={totalReviewsCount} />
        <RiskControlCenter initialData={overview} adminId={admin.id} />
      </section>
    </main>
  );
}
