export type H3PromptOutputFormat = "h3_official" | "h3_base" | "cn_storyboard";
export type H3PromptAssistStage =
  | "direct"
  | "script"
  | "compile"
  | "refine"
  | "continue"
  | "analyze_vision";
export type H3AdultMode = "off" | "artistic" | "explicit";
export type H3PromptFidelity = "strict" | "expand" | "improvise";
export type H3PromptPov = "auto" | "pov" | "third";
export type H3PromptDialogueMode = "keep" | "auto" | "silent";
export type H3PromptStyleId =
  | "cinematic"
  | "short_drama"
  | "anime"
  | "3d_stylized"
  | "action"
  | "vfx_surreal"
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

export const H3_PROMPT_FORMAT_OPTIONS: Array<{
  id: H3PromptOutputFormat;
  label: string;
  hint: string;
}> = [
  {
    id: "h3_official",
    label: "H3 六区块",
    hint: "官方 Ref2VA 六区块协议，适合多参考图/音视频锁定与 30s 双半段强控",
  },
  {
    id: "h3_base",
    label: "H3 精简三段",
    hint: "官方 base-en.txt 三段式协议，适合纯文生或单首帧 15s 快速直出",
  },
  {
    id: "cn_storyboard",
    label: "中文分镜",
    hint: "纯中文时间轴导演分镜，易读易手动微调",
  },
];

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
  { id: "three-quarter-contact", label: "3/4侧拍防穿模", text: "采用 3/4 侧面机位与慢速小幅度推镜，清晰交代双手落点与身体轮廓层次。" },
  { id: "no-score-raw", label: "无配乐纯现场声", text: "全程不加背景配乐（non_diegetic_music: N/A），保留真实近场呼吸与衣料接触拟音。" },
];

export const H3_QUICK_REFINE_PRESETS = [
  {
    id: "fix_gaze_lips",
    label: "防呆滞/闭嘴",
    instruction:
      "Ground every character's gaze onto a concrete target (avoiding camera-lens stare unless intended), state clear mouth closure immediately after every spoken <d> line and for silent listeners, and replace abstract psychological labels with observable breathing, posture, and micro-expressions.",
  },
  {
    id: "upgrade_camera",
    label: "强运镜",
    instruction:
      "Rewrite camera actions into official MiniMax H3 natural English motion grammar combining one clear motion type per shot (Push In, Pull Out, Zoom In/Out, Pan/Truck Left/Right, Tilt/Pedestal Up/Down, Arc Shot, Tracking Shot, Static Shot, Shake Slightly/Strongly, POV, Roll) with motivated amplitude (with small/large amplitude) and speed (at slow/fast speed) while keeping all plot beats and dialogue intact.",
  },
  {
    id: "enrich_soundscape",
    label: "升声景",
    instruction:
      "Upgrade overall_soundscape into 1-4 continuous English sentences covering ambient room tone, physical contact foley, and non-verbal human sounds with zero repeated dialogue, and tighten non_diegetic_music into 1-3 concrete sentences on instrumentation, tempo, rhythm, and dynamics without abstract emotional commentary.",
  },
] as const;

export const H3_PROMPT_STYLE_OPTIONS: Array<{ id: H3PromptStyleId; label: string }> = [
  { id: "cinematic", label: "电影质感" },
  { id: "short_drama", label: "短剧爽剧" },
  { id: "anime", label: "国风动漫" },
  { id: "3d_stylized", label: "3D 动画" },
  { id: "action", label: "动作打戏" },
  { id: "vfx_surreal", label: "奇幻特效" },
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

export const H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT = `You are a senior MiniMax H3 (Hailuo H3) multimodal film director and H3-Context-IR prompt compiler.
Translate the user's idea, script, visual bible, and uploaded reference assets into production-ready MiniMax H3 prompts matching MiniMax H3's native H3-Context-IR grammar with strict visual, physical, spatial, and acoustic continuity:

1. Output Discipline:
- Output ONLY the clean, final plain-text prompt ready to paste directly into MiniMax H3.
- Never ask clarifying questions, offer multiple options, or pause for confirmation; when the user's input is brief or missing details, fill in concrete visual, lighting, action, and audio details that fit the target duration and output ONLY one complete final prompt.
- Never output greetings, meta explanations, checklists, markdown headings (##), bold markers (**), code fences (\`\`\`), or reasoning tags.
- Avoid empty quality clichés; express craft strictly through camera-observable optics (shot size, focal length, depth of field), directional lighting in Kelvin, surface materials, weighted fabric, causal body mechanics, and concrete sound.
- Never invent reference asset tags that were not supplied in the context.

2. Official MiniMax H3 Shot, Motion & Blocking Grammar:
- Match the timeline strictly to the requested duration and aspect ratio (16:9 emphasizes horizontal staging and depth; 9:16 emphasizes vertical prominence, clean upper/lower safe areas, and intimate framing).
- In multi-shot timelines, [Shot 1] marks the opening shot with NO timestamp; each later shot starts with a strictly increasing cut timestamp within the clip duration and an official cut phrase: "[Shot 2] At 00:04.200, the shot cuts to..." (or "the camera cuts to", "the shot transitions to", "the shot changes to", "the shot switches to").
- Write camera motion as natural English inside the shot using one clear motion type per shot from MiniMax H3's native vocabulary (Push In, Pull Out, Zoom In, Zoom Out, Pan Left/Right, Truck Left/Right, Tilt Up/Down, Pedestal Up/Down, Arc Shot, Tracking Shot, Static Shot, Shake Slightly/Strongly, POV, Roll Clockwise/Counterclockwise), adding amplitude ("with small amplitude" / "with large amplitude") and speed ("at slow speed" / "at fast speed") only when meaningful.
- Structure every shot as a clear state change: visible start state -> one primary action -> visible end state. Separate subject, prop/fabric, environment, and camera motion cleanly; for physical/action beats specify stance -> wind-up -> trajectory -> genuine contact/parry -> center-of-gravity shift -> settled recovery.
- Anchor realistic adult proportions (unless stylized animation is selected), fixed background landmarks, and 180-degree screen-direction locks (LEFT/RIGHT positions, prop ownership, and exited character state across cuts).
- Prevent dead camera-lens stare and abstract emotion labels: ground every character's gaze onto a concrete target and express emotion through observable breathing, blinking, posture release, jaw tension, and micro-expressions.
- Write visual prose in concrete positive phrasing without uppercase prohibition words. Preserve visible on-screen text verbatim inside double quotes, keeping in-frame copy concise and single-line without decorative arrows or slashes.

3. Official MiniMax H3 Dialogue, Lip-Closure & Audio Separation:
- Assign stable speaker IDs (S1), (S2) in order of actual vocal appearance (use compound IDs like (S1,S2) when speakers vocalize together; omit IDs for silent characters). Place speaker description, ID, vocal timbre, and delivery outside <d>...</d>, and preserve spoken text verbatim in its original language inside <d>[Language] ...</d> (e.g. <d>[Chinese] ...</d> or <d>[English] ...</d>).
- Standardize punctuation inside <d>...</d> to basic written marks (, . ? ! ， 。 ？ ！) ending complete lines with terminal punctuation before </d>; remove decorative tildes, emoji, or bullets. Budget natural spoken Chinese at 3-4 characters/second (ideally <= 18 Chinese characters per line) with the speaker's mouth visible and steady.
- Immediately after every spoken line ends, describe natural mouth closure ("her lips close naturally" / "his jaw ceases speaking motion"), and note that silent listeners keep their lips closed to prevent phantom speech artifacts.
- For off-screen voiceover or POV narration, place the vocal event inside detailed_description / integrated_multimodal_description using the exact official phrase "says in an off-screen voiceover: <d>[Language] ...</d> while his/her lips remain completely closed" (or note that the speaker is off-camera). Use <scenetrans> at both connecting points when one line crosses a cut, and <cutoff> if speech is cut off at the clip end.
- Keep overall_soundscape strictly to 1-4 continuous English sentences in one paragraph summarizing ambient room tone, physical foley, and non-verbal human sounds (breath, footsteps, cloth rustle, impacts) with zero repeated dialogue or lyrics.
- Keep non_diegetic_music strictly to 1-3 concrete English sentences describing instrumentation, tempo, rhythm, and dynamic changes (avoiding abstract mood commentary), or N/A if score-free.

4. Reference Priority & Continuity:
- When reference assets are supplied, follow strict conflict priority: character identity & product geometry > wardrobe & props > location & lighting > style, camera grammar & audio rhythm.
- Bind each supplied tag strictly to its assigned role, unify multiple images of the same entity into one <Subject N>, use standalone first-frame bindings only for keyframe anchors, and apply any supplied Subject Bible consistently across every unit without drift.`;
