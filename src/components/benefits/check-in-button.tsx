"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DAILY_IMAGE_LIMIT } from "@/lib/generation/daily-image-policy";
import type { ImageQuotaSummary } from "@/lib/generation/daily-image-quota";

type CheckInButtonProps = {
  checkedInToday: boolean;
  onCheckedIn?: (quota: ImageQuotaSummary) => void;
  variant?: "compact" | "default";
};

export function CheckInButton({
  checkedInToday,
  onCheckedIn,
  variant = "default",
}: CheckInButtonProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [hasCheckedInToday, setHasCheckedInToday] = useState(checkedInToday);
  const [message, setMessage] = useState("");
  const isCheckedIn = checkedInToday || hasCheckedInToday;

  async function handleCheckIn() {
    setMessage("");

    const response = await fetch("/api/me/check-in", {
      method: "POST",
    });
    const result = (await response.json()) as {
      data?: {
        checkedIn: boolean;
        rewardImages: number;
        quota: ImageQuotaSummary;
      };
      error?: string;
    };

    if (!response.ok) {
      setMessage(result.error || "签到失败");
      return;
    }

    const payload = result.data;
    if (!payload) {
      setMessage("签到失败");
      return;
    }

    setHasCheckedInToday(true);
    setMessage(payload.checkedIn ? `签到成功，已领取 ${payload.rewardImages} 次` : "今日已签");
    onCheckedIn?.(payload.quota);
    startTransition(() => {
      router.refresh();
    });
  }

  return (
    <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
      <button
        type="button"
        disabled={isPending || isCheckedIn}
        onClick={() => startTransition(handleCheckIn)}
        className={
          variant === "compact"
            ? `inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                isCheckedIn
                  ? "border-[var(--line)] text-[var(--ink-soft)] opacity-60"
                  : "border-[var(--accent)]/40 bg-[var(--accent)]/8 text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--accent)]/14"
              } disabled:cursor-not-allowed`
            : `inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-4 py-2 text-sm font-medium transition ${
                isCheckedIn
                  ? "border-[var(--line)] text-[var(--ink-soft)] opacity-60"
                  : "border-[var(--accent)]/40 bg-[var(--accent)]/8 text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--accent)]/14"
              } disabled:cursor-not-allowed`
        }
      >
        {isPending ? "签到中..." : isCheckedIn ? "✓ 今日已签" : `签到 +${DAILY_IMAGE_LIMIT} 次`}
      </button>
      <span className="sr-only" aria-live="polite">
        {message || `签到可领取 ${DAILY_IMAGE_LIMIT} 次`}
      </span>
    </div>
  );
}

export function StudioImageQuota({ initialQuota }: { initialQuota: ImageQuotaSummary }) {
  const [quota, setQuota] = useState(initialQuota);
  useEffect(() => {
    const control = new AbortController();
    let requestPending = false;
    async function refreshQuota() {
      if (requestPending || document.visibilityState !== "visible") return;
      requestPending = true;
      try {
        const response = await fetch("/api/me/image-quota", { cache: "no-store", signal: control.signal });
        if (response.ok) {
          const data = (await response.json() as { data?: ImageQuotaSummary }).data;
          if (data && !control.signal.aborted) setQuota(data);
        }
      } catch {
        // Retry on the next refresh.
      } finally {
        requestPending = false;
      }
    }
    void refreshQuota();
    const timer = window.setInterval(refreshQuota, 15_000);
    document.addEventListener("visibilitychange", refreshQuota);
    return () => {
      control.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshQuota);
    };
  }, []);

  return (
    <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-xs text-[var(--ink-soft)]">
      <div className="text-right">
        <div>签到剩余 <strong>{quota.dailyRemaining}</strong></div>
        <div>永久剩余 <strong>{quota.permanentRemaining}</strong></div>
      </div>
      <CheckInButton key={quota.dateKey} checkedInToday={quota.checkedIn} onCheckedIn={setQuota} variant="compact" />
    </div>
  );
}
