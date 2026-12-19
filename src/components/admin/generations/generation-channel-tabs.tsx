"use client";

import { Film, ImageIcon } from "lucide-react";
import Link from "next/link";

import { cn } from "@/lib/utils";
import type { GenerationChannelTab } from "./filter-url";

type GenerationChannelTabsProps = {
  activeChannel: GenerationChannelTab;
  h3ActiveCount?: number;
  h3TotalCount?: number;
  imageHref: string;
  h3Href: string;
};

export function GenerationChannelTabs({
  activeChannel,
  h3ActiveCount = 0,
  h3Href,
  h3TotalCount,
  imageHref,
}: GenerationChannelTabsProps) {
  const items: Array<{
    badge?: string | number;
    channel: GenerationChannelTab;
    href: string;
    icon: typeof ImageIcon;
    label: string;
    pulse?: boolean;
  }> = [
    {
      channel: "image",
      href: imageHref,
      icon: ImageIcon,
      label: "图片 / 常规流水",
    },
    {
      badge:
        h3ActiveCount > 0
          ? `${h3TotalCount ?? h3ActiveCount} · ${h3ActiveCount} 进行中`
          : h3TotalCount,
      channel: "h3",
      href: h3Href,
      icon: Film,
      label: "H3 视频流水",
      pulse: h3ActiveCount > 0,
    },
  ];

  return (
    <nav
      aria-label="生成流水类型切换"
      className="inline-flex w-fit flex-wrap items-center gap-1 rounded-xl border border-[#e5dec9] bg-[#efeae2]/85 p-1"
    >
      {items.map((item) => {
        const active = item.channel === activeChannel;
        const Icon = item.icon;
        return (
          <Link
            key={item.channel}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition sm:text-sm",
              active
                ? "border border-[#e5dec9]/90 bg-white font-semibold text-[#292524] shadow-[0_1px_3px_rgba(41,37,36,0.08)]"
                : "text-[#787068] hover:text-[#292524]",
            )}
          >
            <Icon
              className={cn(
                "size-3.5",
                active ? "text-[#c25934]" : "text-[#8c827a]",
              )}
              aria-hidden
            />
            <span>{item.label}</span>
            {item.badge !== undefined ? (
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums",
                  active
                    ? "bg-[#f9e6df] text-[#c25934]"
                    : "bg-black/6 text-[#787068]",
                )}
              >
                {item.pulse ? (
                  <span
                    className="size-1.5 rounded-full bg-sky-500"
                    aria-hidden
                  />
                ) : null}
                {item.badge}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
