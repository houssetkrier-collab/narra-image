"use client";

import { ListFilter, ShieldCheck, SlidersHorizontal } from "lucide-react";

import { AdminLinkTabs } from "../ui/admin-tabs";

type ModerationNavTabsProps = {
  activePath: "/admin/moderation" | "/admin/moderation/risk" | "/admin/settings/moderation";
  totalReviewsCount?: number;
};

export function ModerationNavTabs({
  activePath,
  totalReviewsCount,
}: ModerationNavTabsProps) {
  return (
    <AdminLinkTabs
      ariaLabel="内容风控视图切换"
      activeHref={activePath}
      layoutId="moderation-module-tabs"
      items={[
        {
          badge: totalReviewsCount,
          href: "/admin/moderation",
          icon: ListFilter,
          label: "拦截记录与封禁",
        },
        {
          href: "/admin/moderation/risk",
          icon: ShieldCheck,
          label: "风控引擎与处置",
        },
        {
          href: "/admin/settings/moderation",
          icon: SlidersHorizontal,
          label: "审核规则与敏感词库",
        },
      ]}
    />
  );
}
