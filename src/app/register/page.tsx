import Link from "next/link";
import { redirect } from "next/navigation";

import { AuthForm } from "@/components/marketing/auth-form";
import { AuthShell } from "@/components/marketing/auth-shell";
import { getEnabledOAuthProviders } from "@/lib/auth/oauth-config";
import { getEnv } from "@/lib/env";
import { DAILY_IMAGE_LIMIT } from "@/lib/generation/daily-image-policy";
import { getPublicTurnstileConfig } from "@/lib/auth/turnstile";
import { fromPrismaRole } from "@/lib/prisma-mappers";
import { getCurrentUserRecord } from "@/lib/server/current-user";
import { getLoginCoverDisplayConfig } from "@/lib/server/login-cover";
import { getRequestAppOrigin, projectManagedImageUrlForOrigin } from "@/lib/server/request-origin";
import { listFeaturedWorksPage } from "@/lib/server/works";

export const dynamic = "force-dynamic";

type RegisterPageProps = {
  searchParams?: Promise<{
    error?: string;
    inviteCode?: string;
  }>;
};

export default async function RegisterPage({ searchParams }: RegisterPageProps) {
  const user = await getCurrentUserRecord();
  if (user) {
    redirect(fromPrismaRole(user.role) === "admin" ? "/admin" : "/create");
  }

  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const initialInviteCode =
    typeof resolvedSearchParams?.inviteCode === "string"
      ? resolvedSearchParams.inviteCode
      : "";
  const oauthError =
    typeof resolvedSearchParams?.error === "string"
      ? resolvedSearchParams.error
      : null;

  const [oauthProviders, featuredPage, turnstile, loginCoverConfig, appOrigin] = await Promise.all([
    getEnabledOAuthProviders(),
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
  const cover = loginCoverConfig.mode === "custom"
    ? null
    : featured
      ? {
          authorName: featured.authorName,
          image: projectManagedImageUrlForOrigin(featured.image, appOrigin),
          title: featured.title,
        }
      : null;
  const coverImageUrl = loginCoverConfig.mode === "custom" ? loginCoverConfig.customUrl : null;

  return (
    <AuthShell
      eyebrow="Join Narra"
      title="First in line."
      description={`凭邀请码加入。每天签到领 ${DAILY_IMAGE_LIMIT} 次生图额度，北京时间零点清零。`}
      cover={cover}
      coverImageUrl={coverImageUrl}
      coverCaption="Welcome Aboard"
      footnote={
        <span className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
          <span>已经有账号？</span>
          <Link href="/login" className="font-medium text-[var(--accent)]">
            直接登录
          </Link>
          <span className="text-[var(--ink-soft)]/50">/</span>
          <span>请联系管理员获取邀请码</span>
        </span>
      }
    >
      <AuthForm
        mode="register"
        emailVerificationRequired={getEnv().REGISTRATION_EMAIL_VERIFICATION_ENABLED}
        initialInviteCode={initialInviteCode}
        oauthProviders={oauthProviders}
        oauthError={oauthError}
        turnstile={{
          isEnabled: turnstile.isEnabled,
          siteKey: turnstile.siteKey,
          protectLogin: turnstile.protectLogin,
          protectRegister: turnstile.protectRegister,
        }}
      />
    </AuthShell>
  );
}
