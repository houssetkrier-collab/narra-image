import Link from "next/link";
import { redirect } from "next/navigation";

import { AuthShell } from "@/components/marketing/auth-shell";
import { ForgotPasswordForm } from "@/components/marketing/forgot-password-form";
import { isEmailDeliveryConfigured } from "@/lib/auth/email-delivery";
import { getPublicTurnstileConfig } from "@/lib/auth/turnstile";
import { getCurrentUserRecord } from "@/lib/server/current-user";
import { getLoginCoverDisplayConfig } from "@/lib/server/login-cover";
import {
  getRequestAppOrigin,
  projectManagedImageUrlForOrigin,
} from "@/lib/server/request-origin";
import { listFeaturedWorksPage } from "@/lib/server/works";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "重置密码 — Narra Image",
  description: "通过邮箱验证码重置 Narra Image 登录密码。",
};

export default async function ForgotPasswordPage() {
  const user = await getCurrentUserRecord();
  if (user) {
    redirect("/settings");
  }

  const [featuredPage, turnstile, loginCoverConfig, appOrigin] =
    await Promise.all([
      listFeaturedWorksPage({ limit: 1 }).catch(() => ({
        hasMore: false,
        items: [] as Array<{ authorName: string; image: string; title: string }>,
        nextCursor: null,
      })),
      getPublicTurnstileConfig(),
      getLoginCoverDisplayConfig(),
      getRequestAppOrigin(),
    ]);

  const featured = featuredPage.items[0] ?? null;
  const cover =
    loginCoverConfig.mode === "custom"
      ? null
      : featured
        ? {
            authorName: featured.authorName,
            image: projectManagedImageUrlForOrigin(featured.image, appOrigin),
            title: featured.title,
          }
        : null;
  const coverImageUrl =
    loginCoverConfig.mode === "custom" ? loginCoverConfig.customUrl : null;

  return (
    <AuthShell
      eyebrow="Account Recovery"
      title="Reset Password"
      description="向注册邮箱发送 6 位一次性验证码，验证后即可设置新密码并使旧登录态失效。"
      cover={cover}
      coverImageUrl={coverImageUrl}
      coverCaption="Account Security"
      footnote={
        <span className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
          <span>想起密码了？</span>
          <Link href="/login" className="font-medium text-[var(--accent)]">
            返回登录
          </Link>
        </span>
      }
    >
      <ForgotPasswordForm
        emailDeliveryEnabled={isEmailDeliveryConfigured()}
        turnstile={{
          isEnabled: turnstile.isEnabled,
          siteKey: turnstile.siteKey,
          protectLogin: turnstile.protectLogin,
        }}
      />
    </AuthShell>
  );
}
