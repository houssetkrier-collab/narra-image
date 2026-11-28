export function getPublicEnv() {
  return {
    NEXT_PUBLIC_SOURCE_URL: process.env.NEXT_PUBLIC_SOURCE_URL ?? "",
    NEXT_PUBLIC_IMAGE_FORCE_HTTPS_HOSTS: process.env.NEXT_PUBLIC_IMAGE_FORCE_HTTPS_HOSTS ?? "",
    NEXT_PUBLIC_IMAGE_OPTIMIZER_BYPASS_HOSTS:
      process.env.NEXT_PUBLIC_IMAGE_OPTIMIZER_BYPASS_HOSTS ?? "",
  };
}

export function getCorrespondingSourceUrl(): string | null {
  const sourceUrl = getPublicEnv().NEXT_PUBLIC_SOURCE_URL.trim();
  if (!sourceUrl) return null;
  try {
    const url = new URL(sourceUrl);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}
