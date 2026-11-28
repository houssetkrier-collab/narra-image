export type ImageDeliveryMode = "site" | "local";

export function supportsDirectImageDelivery(model: string) {
  return /^(?:gpt-image-2(?:[.-]|$)|chatgpt-image-latest$)/i.test(model.trim());
}
