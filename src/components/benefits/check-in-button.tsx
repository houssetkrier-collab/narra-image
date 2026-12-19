"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DAILY_IMAGE_LIMIT } from "@/lib/generation/daily-image-policy";
import type { ImageQuotaSummary } from "@/lib/generation/daily-image-quota";

const REQUEST_TIMEOUT_MS = 12_000;

function isQuota(data: unknown): data is ImageQuotaSummary {
  if (!data || typeof data !== "object") return false;
  const quota = data as Partial<ImageQuotaSummary>;
  return typeof quota.dateKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(quota.dateKey)
    && typeof quota.checkedIn === "boolean"
    && [quota.dailyRemaining, quota.permanentRemaining].every((count) =>
      typeof count === "number" && Number.isSafeInteger(count) && count >= 0);
}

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
  const failed = Boolean(message) && !isPending && !isCheckedIn;

  async function handleCheckIn() {
    setMessage("");

    try {
      const response = await fetch("/api/me/check-in", {
        method: "POST", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const result = await response.json();
      if (!response.ok) {
        setMessage(typeof result?.error === "string" && result.error ? result.error : "签到失败，请重试");
        return;
      }
      const payload = result?.data;
      if (!isQuota(payload?.quota) || !payload.quota.checkedIn || typeof payload.checkedIn !== "boolean") {
        setMessage("未能确认签到结果，请重试");
        return;
      }
      setHasCheckedInToday(true);
      setMessage(payload.checkedIn ? "签到成功，已领取 " + DAILY_IMAGE_LIMIT + " 次" : "今日已签");
      onCheckedIn?.(payload.quota);
      startTransition(() => router.refresh());
    } catch {
      setMessage("未能确认签到结果，请检查网络后重试");
    }
  }

  return (
    <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
      <button
        type="button"
        disabled={isPending || isCheckedIn}
        title={failed ? message : undefined}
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
        {isPending ? "签到中..." : isCheckedIn ? "✓ 今日已签" : failed ? "签到失败，重试" : `签到 +${DAILY_IMAGE_LIMIT} 次`}
      </button>
      <span className="sr-only" aria-live="polite">
        {message || `签到可领取 ${DAILY_IMAGE_LIMIT} 次`}
      </span>
    </div>
  );
}

export function StudioImageQuota({ initialQuota }: { initialQuota: ImageQuotaSummary }) {
  const [quota, setQuota] = useState(initialQuota);
  const inFlight = useRef<AbortController | null>(null);

  function applyCheckIn(next: ImageQuotaSummary) {
    // 旧查询即使已读到响应头，也不能在签到后覆盖新的余额。
    inFlight.current?.abort();
    inFlight.current = null;
    setQuota((current) => current.dateKey > next.dateKey ? current : next);
  }

  useEffect(() => {
    async function refreshQuota() {
      if (inFlight.current || document.visibilityState !== "visible") return;
      const control = new AbortController();
      inFlight.current = control;
      const timeout = window.setTimeout(() => control.abort(), REQUEST_TIMEOUT_MS);
      try {
        const response = await fetch("/api/me/image-quota", { cache: "no-store", signal: control.signal });
        if (response.ok) {
          const data = (await response.json() as { data?: ImageQuotaSummary }).data;
          if (isQuota(data) && !control.signal.aborted) setQuota(data);
        }
      } catch {
        // Retry on the next refresh.
      } finally {
        window.clearTimeout(timeout);
        if (inFlight.current === control) inFlight.current = null;
      }
    }
    void refreshQuota();
    const timer = window.setInterval(refreshQuota, 15_000);
    document.addEventListener("visibilitychange", refreshQuota);
    return () => {
      inFlight.current?.abort();
      inFlight.current = null;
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
      <CheckInButton key={quota.dateKey} checkedInToday={quota.checkedIn} onCheckedIn={applyCheckIn} variant="compact" />
    </div>
  );
}
