// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { H3PromptDirectorPanel } from "@/components/video/parts/h3-prompt-director-panel";
import { H3_DEFAULT_PRESETS, type H3PresetInfo } from "@/lib/h3-video/catalog";

const PRESET_15S: H3PresetInfo = H3_DEFAULT_PRESETS[0];
const PRESET_30S: H3PresetInfo = H3_DEFAULT_PRESETS[2];

const VALID_15S_PROMPT = `subject_definitions:
<Subject 1> (@图片1): A 28-year-old swordsman with wet black hair, realistic 7.5-head adult proportions, wearing a charcoal wet trench coat.

summary:
[reference generation] 0-15s (16:9 landscape (1344x768)) — Rainy neon alley confrontation with crisp steel draw and cold spoken line.

retention_analysis:
<Subject 1> (appears in [Shot 1], [Shot 2], [Shot 3]): fully_preserved - face, hair, charcoal coat, lighting Kelvin locked.

detailed_description:
PART RULE: 15s single confrontation ending with drawn blade ready.
Speaker mapping: (S1) = <Subject 1>, low gravelly baritone.
[Shot 1] At 00:00.000: Medium-wide 35mm tracking shot at slow speed behind <Subject 1> under 3200K warm neon and 5600K rain mist.
[Shot 2] At 00:04.500: Close-up 50mm push in with small amplitude at slow speed as rainwater runs across his cheek and right hand grips the hilt.
[Shot 3] At 00:09.200: Medium 3/4 lateral shot as <Subject 1> draws the blade cleanly and (S1) says: <d>[Chinese] 你不该跟到这里。</d>
SET LOCK - Wet narrow neon alley, 3200K warm signage, 5600K cool rain mist.
APPEARANCE & PROPORTION LOCK - <Subject 1> maintains 7.5-head proportions on screen-right.
STYLE TAIL: 35mm cinema optics, fine film grain, 16:9 landscape (1344x768).

overall_soundscape:
00:00.000-00:15.000: Steady heavy rain on asphalt, wet coat rustle, metallic blade draw ring, damp alley reverb.

non_diegetic_music:
Low restrained cello drone pulsing quietly beneath the storm.`;

function Harness({
  initialPrompt = "",
  preset = PRESET_15S,
  hasSitePromptAssist = true,
  images = [],
}: {
  initialPrompt?: string;
  preset?: H3PresetInfo;
  hasSitePromptAssist?: boolean;
  images?: Array<{
    ref: string;
    name: string;
    size: number;
    seconds: number | null;
    role?: "character" | "scene";
  }>;
}) {
  const [prompt, setPrompt] = useState(initialPrompt);
  return (
    <H3PromptDirectorPanel
      selectedPreset={preset}
      prompt={prompt}
      onChangePrompt={setPrompt}
      images={images}
      refVideos={[]}
      refAudios={[]}
      promptAssistAvailable={true}
      hasSitePromptAssist={hasSitePromptAssist}
    />
  );
}

beforeEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("H3PromptDirectorPanel UI workbench", () => {
  it("renders live lint diagnostics, autofix bar, and expandable shot timeline", () => {
    render(
      <Harness
        initialPrompt={VALID_15S_PROMPT}
        preset={PRESET_30S}
        images={[{ ref: "img-1", name: "hero.png", size: 1024, seconds: null, role: "character" }]}
      />,
    );

    // 30s preset without --------- separator must trigger live error badge & autofix button
    expect(screen.getByText(/30 秒模式需以独立分隔行 ---------/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /按体检项自动修复/ })).toBeInTheDocument();

    // Expand timeline preview to inspect parsed subjects, shots, and Chinese dialogue char count
    fireEvent.click(screen.getByRole("button", { name: /镜头时间轴预览/ }));
    expect(screen.getByText("<Subject 1>")).toBeInTheDocument();
    expect(screen.getByText("Shot 3")).toBeInTheDocument();
    expect(screen.getByText("「你不该跟到这里。」")).toBeInTheDocument();
    expect(screen.getByText("7字")).toBeInTheDocument();
  });

  it("consumes SSE stream, detects truncation to show continue button, and supports multi-step undo", async () => {
    const encoder = new TextEncoder();
    const ssePayload = [
      `event: progress\ndata: ${JSON.stringify({ phase: "thinking", chars: 0, thinkingChars: 120 })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ text: "subject_definitions:\n<Subject 1>: A traveler." })}\n\n`,
      `event: done\ndata: ${JSON.stringify({
        prompt: "subject_definitions:\n<Subject 1>: A traveler in rain.",
        model: "deepseek-reasoner",
        stage: "direct",
        format: "h3_official",
        finishReason: "length",
        truncated: true,
        strippedTags: ["@图片2"],
        latencyMs: 850,
        debug: {
          model: "deepseek-reasoner",
          endpointHost: "api.deepseek.com",
          stream: true,
          temperature: null,
          maxTokens: 4096,
          finishReason: "length",
          truncated: true,
          latencyMs: 850,
          visionCount: 0,
          strippedTags: ["@图片2"],
          systemPreview: "SYS",
          userPreview: "USR",
        },
      })}\n\n`,
    ];

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of ssePayload) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream; charset=utf-8" },
      }),
    );

    render(
      <Harness
        initialPrompt="雨夜霓虹巷口，主角回头拔刀"
        preset={PRESET_15S}
        images={[{ ref: "img-1", name: "hero.png", size: 1024, seconds: null, role: "scene" }]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /AI 导演编排/ }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /继续补全/ })).toBeInTheDocument();
    });

    const reqBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) as {
      stream: boolean;
      assets: Array<{ kind: string; index: number; role: string }>;
    };
    expect(reqBody.stream).toBe(true);
    expect(reqBody.assets).toEqual([
      expect.objectContaining({ kind: "image", index: 1, role: "scene" }),
    ]);

    const textarea = screen.getByPlaceholderText(/直接写一句画面想法/);
    expect(textarea).toHaveValue("subject_definitions:\n<Subject 1>: A traveler in rain.");
    expect(screen.getByText(/已截断 \(length\)/)).toBeInTheDocument();

    // Undo restores original idea cleanly
    fireEvent.click(screen.getByRole("button", { name: /撤销/ }));
    expect(textarea).toHaveValue("雨夜霓虹巷口，主角回头拔刀");
  });

  it("loads curated official H3 recipe into textarea, switches format to h3_base, and renders quick refine chips", () => {
    render(<Harness initialPrompt="" preset={PRESET_15S} />);

    // Open curated recipe library directly from empty-state shortcut
    fireEvent.click(screen.getByRole("button", { name: /套用精选配方/ }));
    expect(screen.getByText(/星舰舰桥 · 跃迁冲击/)).toBeInTheDocument();

    // Load the official 3-section ready example
    const readyButtons = screen.getAllByRole("button", { name: /直填官方范例/ });
    fireEvent.click(readyButtons[0]);

    const textarea = screen.getByPlaceholderText(/直接写一句画面想法/);
    expect((textarea as HTMLTextAreaElement).value).toContain("integrated_multimodal_description:");
    // Official example passes live lint with 3 shots and exposes new quick refine chips
    expect(screen.getByText(/3 镜 ✓/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "防呆滞/闭嘴" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "强运镜" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "升声景" })).toBeInTheDocument();
  });
});
