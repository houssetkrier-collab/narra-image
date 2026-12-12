"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { ArrowRight } from "lucide-react";

import {
  TurnstileWidget,
  type TurnstileWidgetHandle,
} from "@/components/auth/turnstile-widget";

type ForgotPasswordFormProps = {
  emailDeliveryEnabled: boolean;
  turnstile?: {
    isEnabled: boolean;
    siteKey: string | null;
    protectLogin: boolean;
  } | null;
};

export function ForgotPasswordForm({
  emailDeliveryEnabled,
  turnstile = null,
}: ForgotPasswordFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [email, setEmail] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [sendingCode, setSendingCode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [codeMessage, setCodeMessage] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);

  const requireTurnstile = Boolean(
    turnstile?.isEnabled && turnstile?.siteKey && turnstile?.protectLogin,
  );

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((prev) => prev - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  function resetTurnstile() {
    if (requireTurnstile) {
      setTurnstileToken(null);
      turnstileRef.current?.reset();
    }
  }

  async function handleSendCode() {
    setError(null);
    setCodeMessage(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError("请先填写正确的注册邮箱");
      return;
    }
    if (requireTurnstile && !turnstileToken) {
      setError("请先完成下方的人机验证");
      return;
    }

    setSendingCode(true);
    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: trimmedEmail,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        data?: { message?: string };
        error?: string;
      };
      if (!response.ok) {
        setError(result.error || "发送失败，请稍后重试");
        return;
      }
      setCooldown(60);
      setCodeMessage(
        requireTurnstile
          ? `${result.data?.message || "验证码已发送"}。填写新密码后请再次完成人机验证。`
          : result.data?.message || "验证码已发送，请查收邮件（10 分钟内有效）。",
      );
    } catch {
      setError("网络异常，请稍后重试");
    } finally {
      setSendingCode(false);
      resetTurnstile();
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (newPassword.length < 8 || newPassword.length > 72) {
      setError("新密码长度需在 8 到 72 位之间");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("两次输入的新密码不一致");
      return;
    }
    if (!/^\d{6}$/.test(verificationCode.trim())) {
      setError("请输入 6 位数字验证码");
      return;
    }
    if (requireTurnstile && !turnstileToken) {
      setError("请先完成人机验证");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          verificationCode: verificationCode.trim(),
          newPassword,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) {
        setError(result.error || "重置密码失败，请稍后重试");
        resetTurnstile();
        return;
      }

      startTransition(() => {
        router.push("/login?reset=1");
        router.refresh();
      });
    } catch {
      setError("网络异常，请稍后重试");
      resetTurnstile();
    } finally {
      setSubmitting(false);
    }
  }

  if (!emailDeliveryEnabled) {
    return (
      <div className="grid gap-4">
        <div
          role="status"
          className="rounded-2xl border border-amber-200/80 bg-amber-50/80 px-4 py-4 text-sm leading-relaxed text-amber-800"
        >
          当前站点未配置邮箱发信服务，暂时无法通过邮件自助找回密码。请联系管理员在后台为你重置密码。
        </div>
        <Link href="/login" className="auth-submit-btn text-center">
          返回登录
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="grid gap-4">
      <div className="grid gap-2">
        <label
          htmlFor="reset-email"
          className="text-xs font-medium uppercase tracking-[0.2em] text-[var(--ink-soft)]"
        >
          注册邮箱
        </label>
        <input
          id="reset-email"
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          className="auth-input"
        />
      </div>

      <div className="grid gap-2">
        <label
          htmlFor="reset-code"
          className="text-xs font-medium uppercase tracking-[0.2em] text-[var(--ink-soft)]"
        >
          邮箱验证码
        </label>
        <div className="flex gap-2">
          <input
            id="reset-code"
            name="verificationCode"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            value={verificationCode}
            onChange={(e) => setVerificationCode(e.target.value)}
            placeholder="6 位验证码"
            className="auth-input min-w-0 flex-1"
          />
          <button
            type="button"
            onClick={() => void handleSendCode()}
            disabled={
              sendingCode ||
              cooldown > 0 ||
              (requireTurnstile && !turnstileToken)
            }
            className="min-h-11 shrink-0 rounded-xl border border-[var(--line)] px-3 text-sm disabled:opacity-50"
          >
            {sendingCode
              ? "发送中…"
              : cooldown > 0
                ? `${cooldown}s`
                : "发送验证码"}
          </button>
        </div>
        {requireTurnstile ? (
          <p className="text-xs text-[var(--ink-soft)]">
            请先完成下方人机验证，再点击发送验证码。
          </p>
        ) : null}
        {codeMessage ? (
          <p role="status" className="text-xs text-emerald-700">
            {codeMessage}
          </p>
        ) : null}
      </div>

      <div className="grid gap-2">
        <label
          htmlFor="reset-new-password"
          className="text-xs font-medium uppercase tracking-[0.2em] text-[var(--ink-soft)]"
        >
          新密码
        </label>
        <input
          id="reset-new-password"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          minLength={8}
          maxLength={72}
          required
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          placeholder="至少 8 位"
          className="auth-input"
        />
      </div>

      <div className="grid gap-2">
        <label
          htmlFor="reset-confirm-password"
          className="text-xs font-medium uppercase tracking-[0.2em] text-[var(--ink-soft)]"
        >
          确认新密码
        </label>
        <input
          id="reset-confirm-password"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          minLength={8}
          maxLength={72}
          required
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          placeholder="再次输入新密码"
          className="auth-input"
        />
      </div>

      {requireTurnstile && turnstile?.siteKey ? (
        <div className="flex justify-center">
          <TurnstileWidget
            ref={turnstileRef}
            siteKey={turnstile.siteKey}
            onVerify={(token) => setTurnstileToken(token)}
            onExpire={() => setTurnstileToken(null)}
            onError={() => setTurnstileToken(null)}
          />
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200/80 bg-rose-50/80 px-4 py-3 text-sm text-rose-600 backdrop-blur"
        >
          {error}
        </div>
      ) : null}

      <button
        type="submit"
        disabled={
          submitting || isPending || (requireTurnstile && !turnstileToken)
        }
        className="auth-submit-btn mt-2"
      >
        <span className="flex items-center justify-center gap-2">
          {submitting || isPending ? "重置中..." : "确认重置密码"}
          {!submitting && !isPending ? <ArrowRight className="size-4" /> : null}
        </span>
      </button>
    </form>
  );
}
