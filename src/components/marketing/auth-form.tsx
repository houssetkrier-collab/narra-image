"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Sparkles } from "lucide-react";

import {
  TurnstileWidget,
  type TurnstileWidgetHandle,
} from "@/components/auth/turnstile-widget";

type OAuthProvider = {
  type: string;
  displayName: string;
};

export type AuthFormTurnstile = {
  isEnabled: boolean;
  siteKey: string | null;
  protectLogin: boolean;
  protectRegister: boolean;
};

type AuthFormProps = {
  emailVerificationRequired?: boolean;
  initialInviteCode?: string;
  mode: "login" | "register";
  oauthError?: string | null;
  oauthProviders?: OAuthProvider[];
  resetNotice?: string | null;
  turnstile?: AuthFormTurnstile | null;
};

export function AuthForm({
  mode,
  initialInviteCode = "",
  oauthProviders = [],
  oauthError = null,
  resetNotice = null,
  turnstile = null,
  emailVerificationRequired = false,
}: AuthFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(oauthError);
  const [notice, setNotice] = useState<string | null>(resetNotice);
  const [inviteCode, setInviteCode] = useState(initialInviteCode);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [sendingCode, setSendingCode] = useState(false);
  const [codeMessage, setCodeMessage] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);

  const requireTurnstile =
    Boolean(turnstile?.isEnabled && turnstile?.siteKey) &&
    (mode === "login" ? !!turnstile?.protectLogin : !!turnstile?.protectRegister);

  async function handleSubmit(formData: FormData) {
    setError(null);
    setNotice(null);

    if (requireTurnstile && !turnstileToken) {
      setError("请先完成人机验证");
      return;
    }

    const payload =
      mode === "register"
        ? {
            email: String(formData.get("email") || ""),
            inviteCode: String(formData.get("inviteCode") || ""),
            password: String(formData.get("password") || ""),
            ...(emailVerificationRequired ? { verificationCode: String(formData.get("verificationCode") || "") } : {}),
            ...(turnstileToken ? { turnstileToken } : {}),
          }
        : {
            email: String(formData.get("email") || ""),
            password: String(formData.get("password") || ""),
            ...(turnstileToken ? { turnstileToken } : {}),
          };

    const response = await fetch(
      mode === "register" ? "/api/auth/register" : "/api/auth/login",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      },
    );

    const result = (await response.json()) as {
      data?: {
        user?: {
          role: "user" | "admin";
        };
      };
      error?: string;
    };

    if (!response.ok) {
      setError(result.error || "请求失败，请稍后再试");
      // token 一次性，失败后要重置
      if (requireTurnstile) {
        setTurnstileToken(null);
        turnstileRef.current?.reset();
      }
      return;
    }

    startTransition(() => {
      router.push(result.data?.user?.role === "admin" ? "/admin" : "/create");
      router.refresh();
    });
  }

  async function sendCode() {
    setError(null);
    setCodeMessage(null);
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);
    const email = String(data.get("email") || "").trim();
    if (!/^[0-9]+@qq\.com$/i.test(email) || !inviteCode.trim()) {
      setError("请先填写数字 QQ 邮箱和邀请码");
      return;
    }
    if (requireTurnstile && !turnstileToken) {
      setError("请先完成下方的人机验证");
      return;
    }
    setSendingCode(true);
    try {
      const response = await fetch("/api/auth/send-registration-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, inviteCode, ...(turnstileToken ? { turnstileToken } : {}) }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) setError(result.error || "发送失败，请稍后重试");
      else setCodeMessage("验证码已发送，10 分钟内有效。填写验证码后，请再次完成人机验证。");
    } catch {
      setError("网络异常，请稍后重试");
    } finally {
      setSendingCode(false);
      if (requireTurnstile) {
        setTurnstileToken(null);
        turnstileRef.current?.reset();
      }
    }
  }

  function buildOAuthHref(providerType: string) {
    const trimmed = inviteCode.trim();
    if (!trimmed) return `/api/auth/oauth/${providerType}`;
    return `/api/auth/oauth/${providerType}?inviteCode=${encodeURIComponent(trimmed)}`;
  }

  const hasOAuth = oauthProviders.length > 0;

  return (
    <div className="grid gap-5">
      {notice ? (
        <div
          role="status"
          className="rounded-2xl border border-emerald-200/80 bg-emerald-50/80 px-4 py-3 text-sm text-emerald-700 backdrop-blur"
        >
          {notice}
        </div>
      ) : null}

      <form ref={formRef} action={handleSubmit} className="grid gap-4">
        <div className="grid gap-2">
          <label htmlFor="auth-email" className="text-xs font-medium uppercase tracking-[0.2em] text-[var(--ink-soft)]">
            {mode === "register" ? "数字 QQ 邮箱" : "邮箱"}
          </label>
          <input
            id="auth-email"
            name="email"
            type="email"
            autoComplete={mode === "register" ? "email" : "username"}
            required
            placeholder={mode === "register" ? "数字 QQ 邮箱" : "you@example.com"}
            className="auth-input"
          />
        </div>

        {mode === "register" ? (
          <div className="grid gap-2">
            <label htmlFor="auth-invite" className="text-xs font-medium uppercase tracking-[0.2em] text-[var(--ink-soft)]">
              邀请码
            </label>
            <input
              id="auth-invite"
              name="inviteCode"
              value={inviteCode}
              onChange={(event) => setInviteCode(event.target.value)}
              placeholder="请输入邀请码"
              required
              className="auth-input uppercase"
            />
          </div>
        ) : null}

        {mode === "register" && emailVerificationRequired ? (
          <div className="grid gap-2">
            <label htmlFor="verification-code" className="text-xs font-medium uppercase tracking-[0.2em] text-[var(--ink-soft)]">邮箱验证码</label>
            <div className="flex gap-2">
              <input id="verification-code" name="verificationCode" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required placeholder="6 位验证码" className="auth-input min-w-0 flex-1" />
              <button type="button" onClick={sendCode} disabled={sendingCode || (requireTurnstile && !turnstileToken)} className="min-h-11 shrink-0 rounded-xl border border-[var(--line)] px-3 text-sm disabled:opacity-50">{sendingCode ? "发送中…" : "发送验证码"}</button>
            </div>
            <p className="text-xs text-[var(--ink-soft)]">请先完成下方人机验证，再发送验证码。</p>
            {codeMessage ? <p role="status" className="text-xs text-emerald-700">{codeMessage}</p> : null}
          </div>
        ) : null}

        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="auth-password" className="text-xs font-medium uppercase tracking-[0.2em] text-[var(--ink-soft)]">
              密码
            </label>
            {mode === "login" ? (
              <Link
                href="/forgot-password"
                className="text-xs font-medium text-[var(--accent)] transition hover:underline"
              >
                忘记密码？
              </Link>
            ) : null}
          </div>
          <input
            id="auth-password"
            name="password"
            type="password"
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            required
            placeholder="至少 8 位"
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
          disabled={isPending || (requireTurnstile && !turnstileToken)}
          className="auth-submit-btn mt-2"
        >
          <span className="flex items-center justify-center gap-2">
            {isPending
              ? "处理中..."
              : mode === "register"
                ? "注册并进入创作台"
                : "登录进入创作台"}
            {!isPending ? <ArrowRight className="size-4" /> : null}
          </span>
        </button>
      </form>

      {hasOAuth ? (
        <>
          <div className="flex items-center gap-3 px-1 py-2 text-[11px] uppercase tracking-[0.28em] text-[var(--ink-soft)]/80">
            <span className="h-px flex-1 bg-[var(--line)]" />
            或使用第三方登录
            <span className="h-px flex-1 bg-[var(--line)]" />
          </div>

          <div className="grid gap-3">
            {oauthProviders.map((provider) => (
              <a
                key={provider.type}
                href={buildOAuthHref(provider.type)}
                className="auth-oauth-btn"
              >
                <Sparkles className="size-4 text-[var(--accent)]" />
                <span>使用 {provider.displayName} 登录</span>
              </a>
            ))}

            {mode === "register" ? (
              <p className="text-[11px] leading-5 text-[var(--ink-soft)]/80">
                新用户使用 {oauthProviders[0]?.displayName ?? "第三方账号"} 注册需先填写上方邀请码；
                已绑定账号可直接登录，无需邀请码。
              </p>
            ) : (
              <details className="auth-collapse">
                <summary>
                  <span>需要邀请码？首次第三方登录请填写</span>
                </summary>
                <input
                  value={inviteCode}
                  onChange={(event) => setInviteCode(event.target.value)}
                  placeholder="请输入邀请码"
                  className="auth-input mt-3 w-full uppercase"
                />
                <p className="mt-2 text-[11px] leading-5 text-[var(--ink-soft)]/80">
                  老用户登录可留空；首次绑定第三方账号时邀请码用于消耗名额。
                </p>
              </details>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
