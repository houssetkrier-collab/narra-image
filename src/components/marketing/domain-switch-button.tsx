"use client";

import { useState } from "react";
import { ArrowLeftRight, Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";
import homeHeaderStyles from "./homepage/header.module.css";

export type DomainSwitchButtonProps = {
  targetOrigin: string;
  targetHost: string;
  variant?: "default" | "home" | "mobile" | "home-mobile";
  onNavigate?: () => void;
};

export function DomainSwitchButton({
  targetOrigin,
  targetHost,
  variant = "default",
  onNavigate,
}: DomainSwitchButtonProps) {
  const [switching, setSwitching] = useState(false);

  async function handleSwitch() {
    if (switching) return;
    setSwitching(true);
    const returnTo =
      typeof window !== "undefined"
        ? `${window.location.pathname}${window.location.search}`
        : "/";
    const fallbackUrl = `${targetOrigin}${returnTo.startsWith("/") ? returnTo : "/"}`;

    try {
      const response = await fetch("/api/auth/domain-switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ returnTo }),
      });
      if (response.ok) {
        const data = (await response.json()) as { url?: string };
        if (typeof data.url === "string") {
          const parsed = new URL(data.url);
          if (parsed.origin === targetOrigin) {
            onNavigate?.();
            window.location.assign(data.url);
            return;
          }
        }
      }
    } catch {
      // Fall back to direct domain switch if handoff endpoint is unreachable.
    }

    onNavigate?.();
    window.location.assign(fallbackUrl);
  }

  const title = `切换至 ${targetHost}（已登录自动免密跳转）`;

  if (variant === "home") {
    return (
      <button
        type="button"
        onClick={handleSwitch}
        disabled={switching}
        title={title}
        aria-label={title}
        className={homeHeaderStyles.domainSwitch}
      >
        {switching ? (
          <Loader2 className="animate-spin" aria-hidden="true" />
        ) : (
          <ArrowLeftRight aria-hidden="true" />
        )}
        <span>切换线路</span>
      </button>
    );
  }

  if (variant === "home-mobile") {
    return (
      <button
        type="button"
        onClick={handleSwitch}
        disabled={switching}
        title={title}
        className={homeHeaderStyles.drawerDomainSwitch}
      >
        <span>
          <strong>{switching ? "正在切换线路..." : "切换备用线路"}</strong>
          <small>{targetHost}</small>
        </span>
        {switching ? (
          <Loader2 className="animate-spin" aria-hidden="true" />
        ) : (
          <ArrowLeftRight aria-hidden="true" />
        )}
      </button>
    );
  }

  if (variant === "mobile") {
    return (
      <button
        type="button"
        onClick={handleSwitch}
        disabled={switching}
        title={title}
        className="flex w-full items-center justify-between rounded-2xl border border-[var(--line)]/70 bg-[#fffaf2]/65 px-4 py-3 text-left text-sm font-medium text-[var(--ink)] transition hover:bg-[#fffaf2] disabled:opacity-60"
      >
        <span className="flex min-w-0 items-center gap-3">
          {switching ? (
            <Loader2 className="size-4 shrink-0 animate-spin text-[var(--accent)]" />
          ) : (
            <ArrowLeftRight className="size-4 shrink-0 text-[var(--accent)]" />
          )}
          <span className="min-w-0">
            <span className="block leading-tight">
              {switching ? "正在切换线路..." : "切换备用线路"}
            </span>
            <span className="block truncate text-xs font-normal text-[var(--ink-soft)]">
              {targetHost}
            </span>
          </span>
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleSwitch}
      disabled={switching}
      title={title}
      aria-label={title}
      className={cn(
        "hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--line)] bg-[#fffaf2]/80 px-3 py-1.5 text-xs font-medium text-[var(--ink-soft)] shadow-[0_10px_24px_rgba(84,52,29,0.06)] backdrop-blur-xl transition hover:border-[var(--accent)]/60 hover:bg-[#fffaf2] hover:text-[var(--ink)] disabled:opacity-60 md:inline-flex",
      )}
    >
      {switching ? (
        <Loader2 className="size-3.5 animate-spin text-[var(--accent)]" />
      ) : (
        <ArrowLeftRight className="size-3.5 text-[var(--accent)]" />
      )}
      <span>切换线路</span>
    </button>
  );
}
