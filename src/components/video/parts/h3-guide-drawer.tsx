"use client";

import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  FileCode2,
  Layers,
  Sparkles,
  Tag,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";

import {
  H3_UPLOAD_MAX_BYTES,
  type H3PresetInfo,
  type VideoQuotaSummary,
} from "@/lib/h3-video/catalog";
import { cn } from "@/lib/utils";

type GuideTab = "start" | "assets" | "templates" | "checklist";

type H3GuideDrawerProps = {
  open: boolean;
  onClose: () => void;
  quota: VideoQuotaSummary;
  selectedPreset: H3PresetInfo;
  currentPrompt: string;
  onApplyTemplate: (templateText: string) => void;
};

type GuideTemplate = {
  id: string;
  title: string;
  badge: string;
  hint: string;
  code: string;
};

const GUIDE_TABS: Array<{ id: GuideTab; label: string; icon: typeof Sparkles }> = [
  { id: "start", label: "快速上手", icon: Sparkles },
  { id: "assets", label: "素材标签", icon: Tag },
  { id: "templates", label: "语法模板", icon: FileCode2 },
  { id: "checklist", label: "避坑自检", icon: ClipboardCheck },
];

const GUIDE_TEMPLATES: GuideTemplate[] = [
  {
    id: "15s-ref-six",
    title: "15s 单参考图 · H3 六区块",
    badge: "最稳通用",
    hint: "适合已上传 @图片1 锁人物/风格，多镜头带一句中文台词。",
    code: `subject_definitions:
<Subject 1> is the young adult character in @图片1, preserving facial features, hairstyle, natural skin texture, adult proportions, and wardrobe details across every shot.

summary:
[reference generation] A 15-second live-action cinema sequence featuring <Subject 1> seated beside a rain-streaked café window at night. Across three shots, <Subject 1> looks at a folded paper letter, turns toward the street outside, speaks one quiet Chinese line, and folds the letter closed.

retention_analysis:
<Subject 1> (appears in [Shot 1], [Shot 2], [Shot 3]): fully_preserved - facial identity, hairstyle, proportions, and wardrobe from @图片1 remain consistent under warm 3000K key light and cool 6000K window spill.

detailed_description:
Live-action 35mm cinema style with shallow depth of field, warm 3000K tungsten lamp key light, cool 6000K rain-lit street reflections outside, and subtle film grain.
[Shot 1] A medium shot frames <Subject 1> on screen-left beside a rain-streaked café window, gaze lowered onto a folded cream letter held on the oak table. A warm brass lamp sits on screen-right. The camera pushes in with small amplitude at slow speed as <Subject 1> exhales gently and traces the paper crease.
[Shot 2] At 00:05.200, the shot cuts to a three-quarter close-up holding a static shot. Raindrop shadows slide across the cheek as <Subject 1> looks out at the dark street and says in a soft, steady voice, <Subject 1> (S1): <d>[Chinese] 下一站，我就下车了。</d> Immediately afterward, <Subject 1>'s lips close naturally and the jaw settles still.
[Shot 3] At 00:10.400, the shot transitions to a side medium close-up as the camera trucks right with small amplitude at slow speed. <Subject 1> looks back down, folds the letter neatly along the crease, and rests one palm on top as passing headlights sweep across the wet glass.

overall_soundscape:
Steady rain taps against the glass over a quiet indoor room tone and distant muffled traffic hum. Soft paper rustles as fingers trace and fold the letter, paired with one subtle natural exhale.

non_diegetic_music:
Sparse solo piano notes at a slow tempo over a restrained low cello sustain that stays quiet beneath the dialogue and fades out in the final second.`,
  },
  {
    id: "15s-base-three",
    title: "15s 纯文生 · H3 精简三段",
    badge: "直出轻量",
    hint: "不传参考图或只用单首帧时最顺手，结构更短更直观。",
    code: `integrated_multimodal_description: [Shot 1] Live-action cinematic wide shot of a sunlit rooftop garden at golden hour, 3200K warm side light grazing terracotta pots and swaying linen laundry. A young baker in a flour-dusted apron walks from screen-left to screen-right carrying a wooden tray of steamy loaves; the camera tracks right with small amplitude at slow speed. [Shot 2] At 00:05.500, the shot cuts to a close-up of the wooden tray set gently onto a weathered iron table as the baker exhales and breaks open a crusty loaf, crisp steam rising into the backlight. [Shot 3] At 00:10.500, the shot transitions to a medium close-up holding a static shot; the baker glances down at the warm bread with a relaxed half-smile, lips closed, while a gentle breeze lifts the corner of a white linen cloth behind.

overall_soundscape:
Light rooftop breeze rustles laundry and leaves over distant soft city hum. Footsteps brush concrete, the wooden tray thuds softly onto iron, and crisp bread crust crackles as it splits apart.

non_diegetic_music:
N/A`,
  },
  {
    id: "30s-dual-skeleton",
    title: "30s 双半段骨架（必带 ---------）",
    badge: "30 秒必用",
    hint: "两半段各含完整 6 个区块，后半段时间码重新从 00:00 算到 < 00:15。",
    code: `subject_definitions:
<Subject 1> is the adult character in @图片1, preserving face, hair, proportions, and outfit across all shots.

summary:
[reference generation] SUB-PART 1 of 2 (0-15s) - Describe the opening setup, movement, and exact closing frame state.

retention_analysis:
<Subject 1> (appears in [Shot 1], [Shot 2], [Shot 3]): fully_preserved - face, hair, proportions, outfit, and lighting Kelvin locked.

detailed_description:
Establish style, focal length, color palette, and directional lighting in Kelvin matching the selected aspect ratio.
[Shot 1] Opening framing without any timestamp; one camera motion, concrete gaze target, start state -> action -> end state.
[Shot 2] At 00:05.000, the shot cuts to a closer angle carrying over left/right positions and props.
[Shot 3] At 00:10.000, the shot cuts to the closing beat; end with a clear, steady pose and lighting state for handoff.

overall_soundscape:
Ambient tone, physical contact foley, and non-verbal human sounds (no repeated dialogue).

non_diegetic_music:
Concrete instrumentation, tempo, rhythm, and dynamics, or N/A.
---------
subject_definitions:
<Subject 1> is the adult character in @图片1, preserving face, hair, proportions, and outfit across all shots.

summary:
[reference generation] SUB-PART 2 of 2 (15-30s) - Continue directly from the closing frame of SUB-PART 1 through the ending beat.

retention_analysis:
<Subject 1> (appears in [Shot 1], [Shot 2], [Shot 3]): fully_preserved - identical identity, wardrobe, props, and lighting Kelvin carried over.

detailed_description:
Continue the exact same style, lens texture, palette, and lighting direction from SUB-PART 1.
[Shot 1] No timestamp. Match SUB-PART 1's closing camera direction, pose, lighting, and prop position, then advance the action.
[Shot 2] At 00:04.800, the shot cuts to the next beat (reset timestamps strictly below 00:15.000).
[Shot 3] At 00:10.200, the shot transitions to the final settling frame.

overall_soundscape:
Continuous ambient soundscape and physical foley aligned with SUB-PART 2 actions.

non_diegetic_music:
Continue or resolve the same instrumentation and tempo, or N/A.`,
  },
];

const CHECKLIST_ITEMS = [
  "走了模板 / AI 导演编排 / 配方库（没有裸写大白话自然语言）",
  "画幅比例和所选档位一致（竖屏别写 16:9，横屏别写 9:16）",
  "每张已传素材都选好了用途，并用 @图片N 写进正文（无 @图一 或越界编号）",
  "30 秒已用单独一行 --------- 拆两半段，且后半段时间码重新 < 00:15.000",
  "[Shot 1] 没写时间戳，台词放进 <d>[Chinese] ...</d>（≤18 字且写明说完闭嘴）",
  "底部实时体检条没有红字报错（有红字先点「按体检项自动修复」）",
];

export function H3GuideDrawer({
  open,
  onClose,
  quota,
  selectedPreset,
  currentPrompt,
  onApplyTemplate,
}: H3GuideDrawerProps) {
  const [activeTab, setActiveTab] = useState<GuideTab>("start");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyErrorId, setCopyErrorId] = useState<string | null>(null);
  const [confirmReplaceId, setConfirmReplaceId] = useState<string | null>(null);
  const [checked, setChecked] = useState<boolean[]>(() => CHECKLIST_ITEMS.map(() => false));

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const isPortrait =
    (selectedPreset.height ?? selectedPreset.canvasHeight ?? 0) >
    (selectedPreset.width ?? selectedPreset.canvasWidth ?? 0);
  const is30s = selectedPreset.defaultSeconds >= 30;
  const checkedCount = checked.filter(Boolean).length;
  const imgMaxMb = Math.round(H3_UPLOAD_MAX_BYTES.image / (1024 * 1024));
  const vidMaxMb = Math.round(H3_UPLOAD_MAX_BYTES.video / (1024 * 1024));
  const audMaxMb = Math.round(H3_UPLOAD_MAX_BYTES.audio / (1024 * 1024));

  async function handleCopy(tpl: GuideTemplate) {
    setCopyErrorId(null);
    try {
      await navigator.clipboard.writeText(tpl.code);
      setCopiedId(tpl.id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === tpl.id ? null : prev));
      }, 1800);
    } catch {
      setCopyErrorId(tpl.id);
    }
  }

  function handleApply(tpl: GuideTemplate) {
    if (currentPrompt.trim().length > 0 && confirmReplaceId !== tpl.id) {
      setConfirmReplaceId(tpl.id);
      return;
    }
    setConfirmReplaceId(null);
    onApplyTemplate(tpl.code);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#2b2119]/40 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="h3-guide-title"
    >
      <div
        className="flex h-full w-full max-w-lg flex-col border-l border-[var(--line)] bg-[#fffaf2] shadow-[0_0_50px_rgba(43,33,25,0.22)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶部标题栏 */}
        <header className="flex items-start justify-between gap-3 border-b border-[var(--line)]/80 bg-white/75 px-5 py-4 backdrop-blur-sm">
          <div className="min-w-0">
            <h2
              id="h3-guide-title"
              className="flex items-center gap-2 text-base font-semibold text-[var(--ink)]"
            >
              <span className="flex size-7 items-center justify-center rounded-xl bg-[#fff0e0] text-[var(--accent)]">
                <BookOpen className="size-4" />
              </span>
              H3 视频写词教程（必看）
            </h2>
            <p className="mt-1 text-xs text-[var(--ink-soft)]">
              当前档位：
              <span className="font-semibold text-[var(--ink)]">{selectedPreset.label}</span>
              <span className="mx-1">·</span>
              <span className="font-mono">
                {selectedPreset.defaultSeconds}s · {isPortrait ? "9:16 竖屏" : "16:9 横屏"}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭写词教程"
            className="rounded-xl border border-[var(--line)] bg-white p-1.5 text-[var(--ink-soft)] transition hover:border-[var(--accent)] hover:text-[var(--ink)]"
          >
            <X className="size-4" />
          </button>
        </header>

        {/* 核心警示条 */}
        <div className="border-b border-amber-200/80 bg-amber-50/95 px-5 py-3 text-xs leading-relaxed text-amber-950">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <p>
              <strong>请走模板，别直接用大白话自然语言硬写！</strong>
              直接写几句口语或粘其他模型（Sora / 可灵 / 60s 模板）很容易动作漂移、画幅错乱、台词乱张嘴并白耗额度。请优先用「AI 导演编排」「配方库」或下方「H3 模板」。
            </p>
          </div>
        </div>

        {/* 分段 Tab */}
        <nav
          aria-label="教程章节"
          className="grid grid-cols-4 gap-1 border-b border-[var(--line)]/70 bg-[#f6efe5]/80 px-4 py-2"
        >
          {GUIDE_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setConfirmReplaceId(null);
                }}
                className={cn(
                  "flex items-center justify-center gap-1 rounded-xl px-2 py-2 text-[11px] font-semibold transition",
                  active
                    ? "bg-white text-[var(--accent)] shadow-2xs ring-1 ring-[var(--line)]"
                    : "text-[var(--ink-soft)] hover:text-[var(--ink)]",
                )}
              >
                <Icon className="size-3.5 shrink-0" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* 正文滚动区 */}
        <div className="flex-1 overflow-y-auto px-5 py-4 text-xs leading-relaxed text-[var(--ink)]">
          {activeTab === "start" ? (
            <div className="space-y-4">
              <section className="rounded-2xl border border-[var(--line)] bg-white/85 p-3.5">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
                  <Layers className="size-3.5 text-[var(--accent)]" />
                  三条正确打开方式（推荐顺序）
                </h3>
                <ol className="mt-2.5 space-y-2.5 text-[var(--ink-soft)]">
                  <li className="rounded-xl bg-[#faf5ed] px-3 py-2">
                    <span className="font-semibold text-[var(--ink)]">
                      1. 最省心：AI 导演编排
                    </span>
                    <p className="mt-0.5">
                      传好参考图并标好用途 → 在主框写一句核心想法（谁 / 在哪 / 做什么 / 说什么）→ 点右上「<strong>AI 导演编排</strong>」自动生成 H3 协议；想先改剧情就切「中文分镜剧本」再一键编译。
                    </p>
                  </li>
                  <li className="rounded-xl bg-[#faf5ed] px-3 py-2">
                    <span className="font-semibold text-[var(--ink)]">
                      2. 套配方：精选社区 &amp; 官方配方库
                    </span>
                    <p className="mt-0.5">
                      展开「<strong>精选社区 &amp; 官方 H3 配方库</strong>」，内置 10 套官方与高口碑结构（电影叙事、短剧、对白、广告、动作、3D/动漫、POV、多参考），点选后改人物与剧情即可。
                    </p>
                  </li>
                  <li className="rounded-xl bg-[#faf5ed] px-3 py-2">
                    <span className="font-semibold text-[var(--ink)]">
                      3. 手写党：严格按 H3 协议模板写
                    </span>
                    <p className="mt-0.5">
                      切换到「语法模板」标签直接复制或填入 <strong>H3 六区块</strong> /{" "}
                      <strong>H3 精简三段</strong>；提交前一定看底部实时体检条，有红字先点「<strong>按体检项自动修复</strong>」。
                    </p>
                  </li>
                </ol>
              </section>

              <section className="rounded-2xl border border-[var(--line)] bg-white/85 p-3.5">
                <h3 className="text-xs font-semibold text-[var(--ink)]">当前站点额度规则（实时同步）</h3>
                <ul className="mt-2 space-y-1.5 text-[var(--ink-soft)]">
                  {quota.siteDailyLimit > 0 ? (
                    <li>
                      • 全站免费池：<strong className="font-mono text-[var(--ink)]">{quota.siteDailyLimit}</strong>{" "}
                      条/天（先到先得，北京时间 00:00 刷新）
                    </li>
                  ) : null}
                  {quota.dailyLimit > 0 ? (
                    <li>
                      • 个人每日上限：<strong className="font-mono text-[var(--ink)]">{quota.dailyLimit}</strong>{" "}
                      次/天
                    </li>
                  ) : null}
                  <li>
                    • 同时排队/生成并发：<strong className="font-mono text-[var(--ink)]">{quota.maxActive}</strong>{" "}
                    条（失败或取消自动退回次数）
                  </li>
                  <li>• 永久额度不占公共池，抢完后仍可继续使用；先跑 15s 验证效果再出 30s。</li>
                </ul>
              </section>

              <section className="rounded-2xl border border-dashed border-[#d8b896] bg-[#fff5e8]/70 p-3.5">
                <p className="font-semibold text-[var(--ink)]">当前档位实时提醒</p>
                <p className="mt-1 text-[var(--ink-soft)]">
                  {is30s
                    ? "你选的是 30 秒长片：正文中必须用单独一行 ---------（9 个横杠）拆成两半段，且后半段切镜时间码重新从 00:00 算到 00:15.000 以下！"
                    : "你选的是 15 秒高清档：不需要 --------- 分隔行，建议控制在 2–4 个连贯镜头。"}
                </p>
                <p className="mt-1 text-[var(--ink-soft)]">
                  画幅是 <strong>{isPortrait ? "9:16 竖屏" : "16:9 横屏"}</strong>，提示词里不要写成相反比例。
                </p>
              </section>
            </div>
          ) : null}

          {activeTab === "assets" ? (
            <div className="space-y-4">
              <section className="rounded-2xl border border-[var(--line)] bg-white/85 p-3.5">
                <h3 className="text-xs font-semibold text-[var(--ink)]">精确引用语法（最容易写错）</h3>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-2.5 text-emerald-900">
                    <p className="font-semibold">✅ 正确写法</p>
                    <p className="mt-1 font-mono text-[11px]">@图片1、@图片2</p>
                    <p className="font-mono text-[11px]">@视频1、@音频1</p>
                  </div>
                  <div className="rounded-xl border border-rose-200 bg-rose-50/80 p-2.5 text-rose-900">
                    <p className="font-semibold">❌ 不要这样写</p>
                    <p className="mt-1 font-mono text-[11px]">@图一、@图1</p>
                    <p className="font-mono text-[11px]">&lt;Picture 1&gt;</p>
                  </div>
                </div>
                <p className="mt-2.5 text-[var(--ink-soft)]">
                  最稳的方法：上传后直接点击素材卡片底下的黑条 <strong>+ @图片1</strong> 一键插入，不会拼错或越界引用。
                </p>
              </section>

              <section className="rounded-2xl border border-[var(--line)] bg-white/85 p-3.5">
                <h3 className="text-xs font-semibold text-[var(--ink)]">6 种用途与冲突优先级</h3>
                <p className="mt-1.5 text-[var(--ink-soft)]">
                  每张图下方下拉框可选：<strong>人物外观</strong>、<strong>服装造型</strong>、
                  <strong>场景环境</strong>、<strong>关键道具</strong>、<strong>首帧构图</strong>、
                  <strong>画风参考</strong>。
                </p>
                <p className="mt-2 rounded-xl bg-[#faf5ed] px-3 py-2 text-[var(--ink-soft)]">
                  <strong className="text-[var(--ink)]">冲突优先级：</strong>
                  身份 / 主体几何 ＞ 服装道具 ＞ 场景光线 ＞ 画风、运镜与音频节奏。同一角色的多张图请在{" "}
                  <code className="rounded bg-white px-1 font-mono">subject_definitions</code>{" "}
                  里合并到同一个 <code className="rounded bg-white px-1 font-mono">&lt;Subject 1&gt;</code>。
                </p>
              </section>

              <section className="rounded-2xl border border-[var(--line)] bg-white/85 p-3.5">
                <h3 className="text-xs font-semibold text-[var(--ink)]">上传上限与省钱技巧</h3>
                <ul className="mt-2 space-y-1.5 text-[var(--ink-soft)]">
                  <li>
                    • 参考图：15s 最多 <strong className="font-mono">7</strong> 张 / 30s 最多{" "}
                    <strong className="font-mono">9</strong> 张（单张 ≤ {imgMaxMb}MB，PNG/JPEG/WebP/GIF/AVIF）
                  </li>
                  <li>
                    • 参考视频：最多 <strong className="font-mono">3</strong> 条（单条 ≤ {vidMaxMb}MB，MP4/MOV/WebM）
                  </li>
                  <li>
                    • 参考音频：最多 <strong className="font-mono">3</strong> 段（单段 ≤ {audMaxMb}MB，MP3/WAV/M4A/OGG/FLAC）
                  </li>
                  <li>
                    • <strong>跨视频锁角色技巧</strong>：展开「角色视觉档案（Subject Bible）」，一次性用视觉模型提取前 4 张参考图写进档案，后续就能关掉看图换纯文本模型快速改词。
                  </li>
                </ul>
              </section>
            </div>
          ) : null}

          {activeTab === "templates" ? (
            <div className="space-y-4">
              <section className="rounded-2xl border border-[var(--line)] bg-white/85 p-3.5 text-[var(--ink-soft)]">
                <h3 className="text-xs font-semibold text-[var(--ink)]">5 条核心语法铁律</h3>
                <ul className="mt-2 space-y-1.5">
                  <li>
                    • <strong className="text-[var(--ink)]">时间码</strong>：
                    <code className="rounded bg-[#faf5ed] px-1 font-mono">[Shot 1]</code> 不写时间戳；后续用{" "}
                    <code className="rounded bg-[#faf5ed] px-1 font-mono">[Shot 2] At 00:04.500, the shot cuts to ...</code>（严格递增且 &lt; 00:15.000）。
                  </li>
                  <li>
                    • <strong className="text-[var(--ink)]">运镜</strong>：每镜只给 1 个主运镜（如{" "}
                    <code className="rounded bg-[#faf5ed] px-1 font-mono">Push In</code> /{" "}
                    <code className="rounded bg-[#faf5ed] px-1 font-mono">Truck Right</code> /{" "}
                    <code className="rounded bg-[#faf5ed] px-1 font-mono">Arc Shot</code> /{" "}
                    <code className="rounded bg-[#faf5ed] px-1 font-mono">Static Shot</code>），搭配幅度与速度。
                  </li>
                  <li>
                    • <strong className="text-[var(--ink)]">台词闭嘴</strong>：用{" "}
                    <code className="rounded bg-[#faf5ed] px-1 font-mono">&lt;d&gt;[Chinese] 台词。&lt;/d&gt;</code>（≤18 字），每句后紧跟自然闭嘴描写；别把{" "}
                    <code className="rounded bg-[#faf5ed] px-1 font-mono">(S1)</code> 写进{" "}
                    <code className="rounded bg-[#faf5ed] px-1 font-mono">retention_analysis</code>。
                  </li>
                  <li>
                    • <strong className="text-[var(--ink)]">声画分层</strong>：
                    <code className="rounded bg-[#faf5ed] px-1 font-mono">overall_soundscape</code> 只写环境底噪/拟音（别重复台词）；
                    <code className="rounded bg-[#faf5ed] px-1 font-mono">non_diegetic_music</code> 只写乐器/速度/强弱（无配乐填{" "}
                    <code className="rounded bg-[#faf5ed] px-1 font-mono">N/A</code>）。
                  </li>
                  <li>
                    • <strong className="text-[var(--ink)]">正向描写</strong>：少写「严禁抖动/严禁扭曲」，改写「固定机位 / 慢速平滑推镜 / 光影色温 3000K / 视线落点」。
                  </li>
                </ul>
              </section>

              {GUIDE_TEMPLATES.map((tpl) => (
                <section
                  key={tpl.id}
                  className="overflow-hidden rounded-2xl border border-[var(--line)] bg-white/90"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)]/60 bg-[#faf5ed]/80 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h4 className="truncate text-xs font-semibold text-[var(--ink)]">
                          {tpl.title}
                        </h4>
                        <span className="shrink-0 rounded-full bg-[#fff0e0] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                          {tpl.badge}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[var(--ink-soft)]">{tpl.hint}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCopy(tpl)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-white px-2 py-1 text-[11px] font-semibold text-[var(--ink-soft)] transition hover:border-[var(--accent)] hover:text-[var(--ink)]"
                      >
                        {copiedId === tpl.id ? (
                          <>
                            <Check className="size-3 text-emerald-600" />
                            已复制
                          </>
                        ) : (
                          <>
                            <Copy className="size-3" />
                            复制
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleApply(tpl)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#5a4a3b] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[var(--accent)]"
                      >
                        填入主框
                      </button>
                    </div>
                  </div>

                  {copyErrorId === tpl.id ? (
                    <p className="bg-rose-50 px-3.5 py-1.5 text-[11px] text-rose-700">
                      浏览器未允许剪贴板复制，请点「填入主框」或手动选中复制。
                    </p>
                  ) : null}

                  {confirmReplaceId === tpl.id ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-3.5 py-2 text-[11px] text-amber-950">
                      <span>主提示词框已有内容，确认用此模板替换？</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmReplaceId(null)}
                          className="rounded-md border border-amber-300 bg-white px-2 py-0.5 font-semibold text-amber-900 hover:bg-amber-100"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => handleApply(tpl)}
                          className="rounded-md bg-amber-700 px-2 py-0.5 font-semibold text-white hover:bg-amber-800"
                        >
                          确认替换
                        </button>
                      </div>
                    </div>
                  ) : null}

                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words bg-[#2b2119] p-3 font-mono text-[10.5px] leading-relaxed text-[#f7eee2]">
                    {tpl.code}
                  </pre>
                </section>
              ))}
            </div>
          ) : null}

          {activeTab === "checklist" ? (
            <div className="space-y-4">
              <section className="rounded-2xl border border-[var(--line)] bg-white/85 p-3.5">
                <h3 className="text-xs font-semibold text-[var(--ink)]">高频翻车避坑</h3>
                <ul className="mt-2 space-y-2 text-[var(--ink-soft)]">
                  <li className="rounded-xl bg-[#faf5ed] px-3 py-2">
                    <span className="font-semibold text-rose-700">选了竖屏却在词里写 16:9</span>
                    <p className="mt-0.5">画幅以左侧按钮为准，正反冲突会导致构图切偏。</p>
                  </li>
                  <li className="rounded-xl bg-[#faf5ed] px-3 py-2">
                    <span className="font-semibold text-rose-700">拿 60s / 其他模型分镜硬塞</span>
                    <p className="mt-0.5">别粘「总时长 60 秒」或带大段标题废话的通用模板，15s 写 2–4 镜、30s 拆双半段。</p>
                  </li>
                  <li className="rounded-xl bg-[#faf5ed] px-3 py-2">
                    <span className="font-semibold text-rose-700">只传图 + 写「按你的想法进行」</span>
                    <p className="mt-0.5">模型不知道保留什么、怎么动；至少写一句主动作并点「AI 导演编排」。</p>
                  </li>
                  <li className="rounded-xl bg-[#faf5ed] px-3 py-2">
                    <span className="font-semibold text-rose-700">同一段词连点 15s + 30s</span>
                    <p className="mt-0.5">会同时消耗 2 次额度；先跑 15s 验证构图和演技，稳了再开 30s。</p>
                  </li>
                </ul>
              </section>

              <section className="rounded-2xl border border-[var(--line)] bg-white/85 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[var(--ink)]">提交前 10 秒自检</h3>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold",
                      checkedCount === CHECKLIST_ITEMS.length
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-[#f3eadf] text-[var(--ink-soft)]",
                    )}
                  >
                    <CheckCircle2 className="size-3" />
                    {checkedCount}/{CHECKLIST_ITEMS.length}
                  </span>
                </div>
                <div className="mt-2.5 space-y-2">
                  {CHECKLIST_ITEMS.map((item, idx) => (
                    <label
                      key={item}
                      className="flex cursor-pointer items-start gap-2 rounded-xl border border-[var(--line)]/60 bg-[#fffdf9] px-3 py-2 text-[var(--ink-soft)] transition hover:border-[var(--accent)]/60"
                    >
                      <input
                        type="checkbox"
                        checked={checked[idx]}
                        onChange={() =>
                          setChecked((prev) => prev.map((v, i) => (i === idx ? !v : v)))
                        }
                        className="mt-0.5 size-3.5 accent-[var(--accent)]"
                      />
                      <span className={cn(checked[idx] && "text-[var(--ink)] line-through opacity-75")}>
                        {item}
                      </span>
                    </label>
                  ))}
                </div>
              </section>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
