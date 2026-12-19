export const inputClass = "min-h-11 w-full rounded-xl border border-[var(--line)] bg-white px-3 py-2 text-sm text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c25934] disabled:opacity-55";
export const buttonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-[var(--line)] bg-white px-4 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[#faf7f1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c25934] disabled:cursor-not-allowed disabled:opacity-55";
export const primaryClass = `${buttonClass} border-transparent bg-[#c25934] text-white hover:bg-[#ad4c2a]`;
export function formatRiskTime(value: string | null) {
  return value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "—";
}
export async function riskRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "请求失败，请稍后重试");
  return data.data as T;
}
export function riskError(error: unknown) {
  return error instanceof Error ? error.message : "网络错误，请稍后重试";
}
