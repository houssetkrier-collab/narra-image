import type { GenerationOutputFormat } from "@/lib/types";

export function supportsAdvancedImageOutput(model: string) {
  return /^gpt-image-2\.6(?:$|[-:])/i.test(model.trim());
}

export function supportsOutputCompression(format: GenerationOutputFormat) {
  return format === "jpeg" || format === "webp";
}
