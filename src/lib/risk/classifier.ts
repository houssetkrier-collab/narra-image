import type { FailureClassification } from "./contracts";

const GUARDRAIL_KEYWORDS = [
  "nudity", "sexuality", "erotic", "sexual", "nsfw", "explicit",
  "content_policy_violation", "safety_policy", "guardrails around nudity",
  "violate our guardrails", "porn", "裸露", "裸体", "移除衣物", "去除衣物",
  "外衣移除", "露骨性行为", "性器官", "色情", "脱衣", "不雅",
];
const INFRA_KEYWORDS = [
  "timeout", "timed out", "i/o timeout", "dial tcp", "econnrefused", "econnreset",
  "etimedout", "http 500", "http 502", "http 503", "http 504", "http 401",
  "http 429", "rate limit", "authentication_error", "密钥无效", "不支持的图片模型",
  "渠道暂不可用",
];

export function classifyGenerationFailure(
  errorMessage: string | null | undefined,
  customKeywords: readonly string[] = [],
): FailureClassification {
  const message = (errorMessage ?? "").normalize("NFKC").toLowerCase();
  const keywords = [...new Set([...GUARDRAIL_KEYWORDS, ...customKeywords]
    .map((keyword) => keyword.normalize("NFKC").trim().toLowerCase()).filter(Boolean))];
  const matchedKeywords = keywords.filter((keyword) => message.includes(keyword));
  if (matchedKeywords.length) return { category: "nsfw_guardrail", matchedKeywords };
  const infraMatches = INFRA_KEYWORDS.filter((keyword) => message.includes(keyword));
  return infraMatches.length
    ? { category: "infra_transient", matchedKeywords: infraMatches }
    : { category: "client_or_other", matchedKeywords: [] };
}
