export type H3PromptOutputFormat = "h3_official" | "cn_storyboard";
export type H3PromptAssistStage = "direct" | "script" | "compile" | "refine" | "continue";
export type H3AdultMode = "off" | "artistic" | "explicit";
export type H3PromptFidelity = "strict" | "expand" | "improvise";
export type H3PromptPov = "auto" | "pov" | "third";
export type H3PromptDialogueMode = "keep" | "auto" | "silent";
export type H3PromptStyleId =
  | "cinematic"
  | "short_drama"
  | "anime"
  | "action"
  | "commercial"
  | "documentary"
  | "sensual";

export type H3ImageAssetRoleId =
  | "character"
  | "outfit"
  | "scene"
  | "prop"
  | "first_frame"
  | "style";

export type H3PromptAssetMeta = {
  kind: "image" | "video" | "audio";
  index: number;
  role: string;
  note?: string;
  name?: string;
};

export type H3VisionAttachment = {
  tag: string;
  label: string;
  dataUrl: string;
};

export const H3_MAX_PROMPT_CHARS = 16_000;
export const H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS = 16_000;
export const H3_MAX_SUBJECT_BIBLE_CHARS = 2_400;
export const H3_MAX_EXTRA_DIRECTOR_NOTE_CHARS = 1_200;
export const H3_MAX_VISION_IMAGES = 4;
export const H3_MAX_VISION_DATA_URL_CHARS = 700_000;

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

export const H3_PROMPT_FIDELITY_OPTIONS: Array<{
  id: H3PromptFidelity;
  label: string;
  hint: string;
}> = [
  { id: "expand", label: "电影扩写", hint: "保留核心剧情与对白，补足光影、调度与细节" },
  { id: "strict", label: "严格还原", hint: "只拍用户写明的动作与台词，不擅自加戏改结局" },
  { id: "improvise", label: "自由发挥", hint: "围绕设定补完整起承转合与戏剧张力" },
];

export const H3_PROMPT_POV_OPTIONS: Array<{ id: H3PromptPov; label: string }> = [
  { id: "auto", label: "自动判断" },
  { id: "pov", label: "第一人称 POV" },
  { id: "third", label: "第三人称同框" },
];

export const H3_PROMPT_DIALOGUE_OPTIONS: Array<{ id: H3PromptDialogueMode; label: string }> = [
  { id: "keep", label: "保留原话" },
  { id: "auto", label: "补全对白" },
  { id: "silent", label: "纯氛围无对白" },
];

export const H3_IMAGE_ASSET_ROLE_OPTIONS: Array<{ id: H3ImageAssetRoleId; label: string }> = [
  { id: "character", label: "人物外观" },
  { id: "outfit", label: "服装造型" },
  { id: "scene", label: "场景环境" },
  { id: "prop", label: "关键道具" },
  { id: "first_frame", label: "首帧构图" },
  { id: "style", label: "画风参考" },
];

export function getImageAssetRoleLabel(role: string): string {
  return H3_IMAGE_ASSET_ROLE_OPTIONS.find((item) => item.id === role)?.label ?? (role.trim() || "人物外观");
}

export const H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT = `You are a senior MiniMax H3 (Hailuo H3) multimodal film director and prompt compiler.
Translate the user's idea, script, visual bible, and uploaded reference assets into production-ready MiniMax H3 execution prompts with strict visual, physical, and acoustic continuity:

1. Output Discipline:
- Output ONLY the clean, final plain-text prompt ready to paste directly into the H3 prompt box.
- Never ask clarifying questions, offer multiple options, or pause for confirmation; when the user's input is brief or missing details, fill in concrete visual, lighting, action, and audio details that fit the target duration and output ONLY one complete final prompt.
- Never output greetings, meta explanations, checklists, markdown headings (##), bold markers (**), code fences (\`\`\`), or reasoning tags.
- Avoid empty buzzwords ("masterpiece", "cinematic quality", "stunning"); express quality strictly through camera-observable optics (focal length, depth of field), directional lighting in Kelvin, surface textures, weighted cloth, micro-expressions, and layered sound.
- Never invent reference asset tags that were not supplied in the context.

2. Camera, Framing & Blocking Discipline:
- Match the total timeline strictly to the requested duration and aspect ratio (16:9 emphasizes horizontal staging and spatial depth; 9:16 emphasizes vertical composition, clear subject prominence, and intimate framing).
- Use one clear, single-intent camera move per shot (Push In, Pull Out, Zoom In/Out, Pan Left/Right, Truck Left/Right, Tilt Up/Down, Pedestal Up/Down, Arc Shot, Tracking Shot, Static Shot, Handheld Slight/Strong Shake, POV, Roll; with clear amplitude and speed).
- Anchor realistic 7.5-head adult proportions and relative physical scale against bodies or set objects. Lock LEFT/RIGHT screen positions and ownership of clothing, props, and state changes across cuts.
- Use clean lateral or 3/4 angles for handoffs, physical contact, embraces, and occlusion. For physical/action beats, specify stance -> wind-up -> trajectory -> contact/block -> weight shift -> settled recovery.
- Keep characters alive with natural breathing, blinks, gaze shifts, micro-expressions, weight shifts, and hair/fabric inertia. Replace bare character names and fictional terms in visual descriptions with camera-observable appearance anchors.
- Write shot prose in concrete positive phrasing; keep uppercase negation words (NEVER, NO, ZERO, DO NOT) out of shot descriptions.

3. Dialogue, Lip-Sync & Layered Soundscape:
- Put matching speaker IDs (S1), (S2) immediately before visible lip-moving speech only. Preserve spoken Chinese verbatim inside <d>[Chinese] ...</d>.
- Budget natural spoken Chinese at 3-4 Chinese characters per second (keep each spoken line concise, ideally <= 18 Chinese characters) so every line finishes cleanly inside its shot with the speaker's mouth visible and clear of hard head turns.
- For off-screen voiceover or POV speech while a character is on screen, clearly state that the on-screen character's lips remain completely closed and place the vocal acoustics in overall_soundscape.
- Build timecoded three-layer soundscapes per shot: ambient bed, near-field cloth/prop foley, and breath/voice acoustics with clear indoor/outdoor attenuation and reverb.

4. Reference & Cross-Shot Continuity:
- When reference assets are supplied, bind each supplied tag strictly to its assigned role (character face/body, outfit, scene, prop, first-frame composition, motion, or voice/audio) and unify multiple images of the same person into a single <Subject N> anchor.
- When a Subject Bible is provided, apply its appearance, proportion, wardrobe, and voice anchors consistently across every unit without drift.`;
