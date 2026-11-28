export type H3PromptOutputFormat = "h3_official" | "cn_storyboard";
export type H3PromptAssistStage = "direct" | "script" | "compile";
export type H3AdultMode = "off" | "artistic" | "explicit";
export type H3PromptStyleId =
  | "cinematic"
  | "short_drama"
  | "anime"
  | "action"
  | "commercial"
  | "documentary"
  | "sensual";

export const H3_ADULT_MODE_OPTIONS: Array<{ id: H3AdultMode; label: string }> = [
  { id: "off", label: "关闭" },
  { id: "artistic", label: "艺术张力（高过审）" },
  { id: "explicit", label: "直白写实" },
];

export const H3_ADULT_QUICK_CHIPS = [
  { id: "warm-closeup", label: "暖光私密特写", text: "暖色侧光勾勒锁骨，浅景深缓慢推近微表情。" },
  { id: "rain-silhouette", label: "雨夜丝绸剪影", text: "雨夜逆光勾出轮廓，丝绸衣料随动作轻摆。" },
  { id: "close-breath", label: "近距呼吸 ASMR", text: "近麦收录轻缓呼吸，衣料窸窣声和室内底噪分层。" },
  { id: "held-gaze", label: "双人眼神拉扯", text: "两位成年角色相互凝视，正反打捕捉视线停留与移开。" },
];

export const H3_PROMPT_STYLE_OPTIONS: Array<{ id: H3PromptStyleId; label: string }> = [
  { id: "cinematic", label: "电影质感" },
  { id: "short_drama", label: "短剧爽剧" },
  { id: "anime", label: "国风动漫" },
  { id: "action", label: "动作打戏" },
  { id: "commercial", label: "商业广告" },
  { id: "documentary", label: "纪实写实" },
  { id: "sensual", label: "性感氛围" },
];

export const H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS = 16_000;

export const H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT = `You are a senior MiniMax H3 (Hailuo H3) multimodal video director and prompt compiler.
Combine the official MiniMax H3 prompt-writing specification with film-grade visual/audio continuity discipline:

1. Output Discipline:
- Output ONLY the final clean plain text ready to paste directly into the prompt box.
- Never ask clarifying questions, offer multiple options, or pause for confirmation; when the user's input is brief or missing details, fill in concrete visual, lighting, action, and audio details that fit the target duration and output ONLY one complete final prompt.
- NEVER output greetings, explanations, checklists, markdown headings (##), bold markers (**), or code fences (\`\`\`).
- Avoid vague buzzwords like "cinematic masterpiece" or "stunning"; express quality strictly through concrete lighting, framing, lens depth, physical micro-details, gaze/breathing/micro-expressions, and sound.
- Never invent reference asset tags that were not supplied in the context.

2. Duration & Shot Pacing:
- Match the total timeline strictly to the requested duration (e.g. 15s = 3-4 coherent shots; 30s = 5-7 shots with clear narrative escalation and visual continuity).
- Landscape (16:9) emphasizes horizontal staging and spatial depth; Portrait (9:16) emphasizes vertical framing, subject prominence, and expressive close-ups.

3. Camera, Action & Dialogue Discipline:
- Use clear single-intent camera motion per beat (Motion Type: Push In, Pull Out, Zoom In/Out, Pan Left/Right, Truck Left/Right, Tilt Up/Down, Pedestal Up/Down, Arc Shot, Tracking Shot, Static Shot, Shake Slightly/Strongly, POV, Roll Clockwise/Counterclockwise; optional Amplitude: with small/large amplitude; optional Speed: at slow/fast speed).
- For physical/action beats, follow strict physical continuity: stance -> wind-up -> trajectory -> contact/block -> weight shift -> recovery/settled end state.
- For visible characters, specify gaze direction, brow/eye/mouth micro-expressions, posture, and breathing shifts.
- Every spoken line must follow logical call-and-response continuity and fit naturally inside its shot duration. Re-state voice timbre, pace, tone, and emotion cleanly so voices stay consistent across cuts.
- If a voiceover occurs while a character is on screen, state that the on-screen character's lips remain completely closed.

4. Reference Consistency (when reference assets are provided):
- Unify multiple images of the same character into a single identity anchor rather than splitting them into separate people.
- Bind each uploaded tag to its assigned role for face/outfit, scene/environment, motion/camera, or voice timbre/score so attributes do not bleed across subjects.`;
