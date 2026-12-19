"use client";

/* eslint-disable @next/next/no-img-element */
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  Cloud,
  Film,
  ImagePlus,
  Loader2,
  Music,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { forwardRef, useRef, useState, type ReactNode } from "react";

import { Alert } from "@/components/ui/alert";
import {
  formatPromptAssetTag,
  H3_UPLOAD_MAX_BYTES,
  type H3PresetInfo,
  type VideoQuotaSummary,
} from "@/lib/h3-video/catalog";
import {
  H3_IMAGE_ASSET_ROLE_OPTIONS,
  type H3ImageAssetRoleId,
} from "@/lib/h3-video/prompt-assist-shared";
import { cn } from "@/lib/utils";

import { H3PromptDirectorPanel } from "./h3-prompt-director-panel";

export type UploadedAssetItem = {
  ref: string;
  name: string;
  size: number;
  seconds: number | null;
  previewUrl?: string;
  file?: File;
  role?: H3ImageAssetRoleId;
  note?: string;
};

type H3ComposerProps = {
  presets: H3PresetInfo[];
  selectedPreset: H3PresetInfo;
  onSelectMode: (name: string) => void;
  prompt: string;
  onChangePrompt: (value: string) => void;
  seconds: number;
  onChangeSeconds: (value: number) => void;
  width: number;
  height: number;
  onChangeSize: (width: number, height: number) => void;
  upscaleHeight: number;
  onChangeUpscaleHeight: (height: number) => void;
  samplerSteps: 8 | 20;
  onChangeSamplerSteps: (steps: 8 | 20) => void;
  interpolate: boolean;
  onChangeInterpolate: (value: boolean) => void;
  images: UploadedAssetItem[];
  refVideos: UploadedAssetItem[];
  refAudios: UploadedAssetItem[];
  sourceVideo: UploadedAssetItem | null;
  uploadingKind: "image" | "video" | "audio" | "sourceVideo" | null;
  onUploadFiles: (
    files: FileList | null,
    target: "image" | "video" | "audio" | "sourceVideo",
  ) => Promise<void>;
  onUpdateImageMeta?: (index: number, patch: { role?: H3ImageAssetRoleId; note?: string }) => void;
  onRemoveImage: (index: number) => void;
  onRemoveRefVideo: (index: number) => void;
  onRemoveRefAudio: (index: number) => void;
  onRemoveSourceVideo: () => void;
  onInsertAssetTag: (kind: "image" | "video" | "audio", index: number) => void;
  quota: VideoQuotaSummary;
  r2Configured: boolean;
  configured: boolean;
  promptAssistAvailable?: boolean;
  hasSitePromptAssist?: boolean;
  submitting: boolean;
  canSubmit: boolean;
  error: string | null;
  onDismissError: () => void;
  onSubmit: () => void;
  onOpenGuide?: () => void;
  turnstileSlot?: ReactNode;
};

export const H3Composer = forwardRef<HTMLTextAreaElement, H3ComposerProps>(
  function H3Composer(props, ref) {
    const {
      presets,
      selectedPreset,
      onSelectMode,
      prompt,
      onChangePrompt,
      images,
      refVideos,
      refAudios,
      uploadingKind,
      onUploadFiles,
      onUpdateImageMeta,
      onRemoveImage,
      onRemoveRefVideo,
      onRemoveRefAudio,
      onInsertAssetTag,
      quota,
      r2Configured,
      configured,
      promptAssistAvailable = true,
      hasSitePromptAssist = false,
      submitting,
      canSubmit,
      error,
      onDismissError,
      onSubmit,
      onOpenGuide,
      turnstileSlot,
    } = props;

    const [advancedMediaOpen, setAdvancedMediaOpen] = useState(false);

    const imageInputRef = useRef<HTMLInputElement | null>(null);
    const refVideoInputRef = useRef<HTMLInputElement | null>(null);
    const refAudioInputRef = useRef<HTMLInputElement | null>(null);

    return (
      <aside className="flex w-full shrink-0 flex-col border-b border-[var(--line)]/70 bg-[#fffaf2]/78 px-4 py-5 backdrop-blur-md lg:h-full lg:w-[27.5rem] lg:overflow-y-auto lg:border-b-0 lg:border-r lg:px-5">
        {/* 顶部独立视频额度条 */}
        <div className="mb-4 rounded-2xl border border-[var(--line)] bg-white/85 p-3.5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
              <Film className="size-3.5 text-[var(--accent)]" />
              MiniMax H3 视频额度
            </span>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold",
                r2Configured
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-amber-50 text-amber-700",
              )}
            >
              <Cloud className="size-3" />
              {r2Configured ? "R2 永久保存" : "云端暂存 3 天"}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2 text-xs text-[var(--ink-soft)]">
            <span>
              剩余可用{" "}
              <strong className="font-mono text-base text-[var(--accent)]">
                {quota.totalRemaining}
              </strong>{" "}
              次
              <span className="ml-1.5 text-[11px]">
                {quota.siteDailyLimit > 0
                  ? quota.dailyLimit > 0
                    ? `（今日可抢 ${quota.dailyRemaining} · 个人已用 ${quota.dailyUsed}/${quota.dailyLimit} · 永久 ${quota.permanentRemaining}）`
                    : `（全站池可抢 ${quota.dailyRemaining} · 永久 ${quota.permanentRemaining}）`
                  : `（今日 ${quota.dailyRemaining}/${quota.dailyLimit} · 永久 ${quota.permanentRemaining}）`}
              </span>
            </span>
            <span className="font-mono text-[11px]">
              并发 {quota.activeCount}/{quota.maxActive}
            </span>
          </div>
          {quota.siteDailyLimit > 0 ? (
            <div className="mt-2.5 rounded-xl border border-[var(--line)]/70 bg-[#faf6ef] px-2.5 py-2">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-[var(--ink-soft)]">
                  今日全站免费池（先到先得）
                </span>
                {(quota.siteDailyRemaining ?? 0) > 0 ? (
                  <span className="font-mono font-semibold text-emerald-700">
                    余 {quota.siteDailyRemaining ?? 0} / {quota.siteDailyLimit}
                  </span>
                ) : (
                  <span className="font-semibold text-rose-600">
                    今日已抢完 · 次日 00:00 刷新
                  </span>
                )}
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#e8dccb]">
                <div
                  className={cn(
                    "h-full rounded-full transition-all",
                    (quota.siteDailyRemaining ?? 0) > 0 ? "bg-[var(--accent)]" : "bg-rose-400",
                  )}
                  style={{
                    width: `${Math.min(
                      100,
                      Math.max(
                        0,
                        Math.round(((quota.siteDailyRemaining ?? 0) / quota.siteDailyLimit) * 100),
                      ),
                    )}%`,
                  }}
                />
              </div>
            </div>
          ) : null}
        </div>

        {/* 15 秒 + 30 秒四档精选网格 */}
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ink-soft)]">
          <span>选择出片规格（15s 高清 / 30s 长片）</span>
          {onOpenGuide ? (
            <button
              type="button"
              onClick={onOpenGuide}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#e3c3a1] bg-[#fff3e4] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)] transition hover:border-[var(--accent)] hover:bg-[#ffe8cf]"
            >
              <BookOpen className="size-3" />
              写词教程
            </button>
          ) : null}
        </div>
        <div className="mb-3 grid grid-cols-2 gap-2">
          {presets.map((preset) => {
            const active = selectedPreset.name === preset.name;
            const is30s = preset.defaultSeconds >= 30;
            return (
              <button
                key={preset.name}
                type="button"
                disabled={!preset.available}
                onClick={() => onSelectMode(preset.name)}
                className={cn(
                  "flex flex-col items-start rounded-xl border px-3 py-2.5 text-left transition",
                  active
                    ? "border-[var(--accent)] bg-[#fff3e8] text-[var(--ink)] shadow-2xs"
                    : "border-[var(--line)] bg-white/80 text-[var(--ink-soft)] hover:border-[#c8a98a] hover:text-[var(--ink)]",
                  !preset.available && "cursor-not-allowed opacity-45",
                )}
              >
                <div className="flex w-full items-center justify-between gap-1">
                  <span className="text-xs font-semibold text-[var(--ink)]">{preset.label}</span>
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[9px] font-semibold",
                      is30s
                        ? "bg-amber-100 text-amber-800"
                        : "bg-emerald-100 text-emerald-800",
                    )}
                  >
                    {is30s ? "30s" : "768P"}
                  </span>
                </div>
                <span className="mt-1 font-mono text-[10px] text-[var(--ink-soft)]">
                  {preset.width && preset.height ? `${preset.width}×${preset.height}` : ""} · 最多{" "}
                  {preset.maxImages} 图
                </span>
              </button>
            );
          })}
        </div>

        {/* 当前模式说明 */}
        <p className="mb-3 rounded-xl bg-[#f5ece0]/80 px-3 py-2 text-[11px] leading-relaxed text-[var(--ink-soft)]">
          {selectedPreset.description}
        </p>

        {/* 参考图上传区（支持每张图指定用途，供 AI 导演精确绑定） */}
        {selectedPreset.maxImages > 0 ? (
          <div className="mb-3">
            <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[var(--ink-soft)]">
              <span>
                参考图（{images.length}/{selectedPreset.maxImages} 张 · 可标注用途）
              </span>
              {images.length < selectedPreset.maxImages ? (
                <button
                  type="button"
                  disabled={uploadingKind !== null}
                  onClick={() => imageInputRef.current?.click()}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent)] hover:underline disabled:opacity-50"
                >
                  {uploadingKind === "image" ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : (
                    <ImagePlus className="size-3.5" />
                  )}
                  添加图片
                </button>
              ) : null}
            </div>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                void onUploadFiles(e.target.files, "image");
                e.target.value = "";
              }}
            />
            {images.length > 0 ? (
              <div className="grid grid-cols-3 gap-2">
                {images.map((item, idx) => (
                  <div
                    key={`${item.ref}-${idx}`}
                    className="group relative flex flex-col overflow-hidden rounded-xl border border-[var(--line)] bg-white"
                  >
                    <div className="relative">
                      {item.previewUrl ? (
                        <img
                          src={item.previewUrl}
                          alt={item.name}
                          className="h-20 w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-20 items-center justify-center bg-[#f3eadf] text-[10px] text-[var(--ink-soft)]">
                          图 {idx + 1}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => onRemoveImage(idx)}
                        aria-label={`移除参考图 ${idx + 1}`}
                        className="absolute right-1 top-1 rounded-full bg-black/65 p-0.5 text-white hover:bg-rose-500"
                      >
                        <X className="size-3" />
                      </button>
                    </div>
                    <select
                      aria-label={`参考图 ${idx + 1} 用途`}
                      value={item.role || "character"}
                      onChange={(e) =>
                        onUpdateImageMeta?.(idx, { role: e.target.value as H3ImageAssetRoleId })
                      }
                      className="w-full border-t border-[var(--line)]/60 bg-[#fffaf3] px-1 py-0.5 text-[10px] font-medium text-[var(--ink)] outline-none focus:bg-white"
                    >
                      {H3_IMAGE_ASSET_ROLE_OPTIONS.map((roleOpt) => (
                        <option key={roleOpt.id} value={roleOpt.id}>
                          {roleOpt.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => onInsertAssetTag("image", idx)}
                      title="点击插入标签到主提示词"
                      className="block w-full truncate bg-[#2b2119]/85 px-1.5 py-0.5 text-center font-mono text-[10px] text-white transition hover:bg-[var(--accent)]"
                    >
                      + {formatPromptAssetTag(selectedPreset, "image", idx + 1)}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <button
                type="button"
                disabled={uploadingKind !== null}
                onClick={() => imageInputRef.current?.click()}
                className="flex h-16 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--line)] bg-white/55 text-xs text-[var(--ink-soft)] transition hover:border-[var(--accent)] hover:bg-white"
              >
                {uploadingKind === "image" ? (
                  <Loader2 className="size-4 animate-spin text-[var(--accent)]" />
                ) : (
                  <ImagePlus className="size-4" />
                )}
                {uploadingKind === "image"
                  ? "正在上传参考图…"
                  : `点击上传参考图（支持多选，≤${Math.round(H3_UPLOAD_MAX_BYTES.image / (1024 * 1024))}MB/张）`}
              </button>
            )}
          </div>
        ) : null}

        {/* 折叠高级参考素材：参考视频 & 参考音频 */}
        {selectedPreset.maxRefVideos > 0 || selectedPreset.maxRefAudios > 0 ? (
          <div className="mb-3 rounded-xl border border-[var(--line)]/80 bg-white/60">
            <button
              type="button"
              onClick={() => setAdvancedMediaOpen((prev) => !prev)}
              className="flex w-full items-center justify-between px-3 py-2 text-xs font-semibold text-[var(--ink-soft)] hover:text-[var(--ink)]"
            >
              <span>
                高级参考素材（视频 {refVideos.length}/{selectedPreset.maxRefVideos} · 音频{" "}
                {refAudios.length}/{selectedPreset.maxRefAudios}）
              </span>
              {advancedMediaOpen ? (
                <ChevronUp className="size-3.5" />
              ) : (
                <ChevronDown className="size-3.5" />
              )}
            </button>
            {advancedMediaOpen ? (
              <div className="grid gap-2.5 border-t border-[var(--line)]/60 p-3">
                {selectedPreset.maxRefVideos > 0 ? (
                  <div>
                    <input
                      ref={refVideoInputRef}
                      type="file"
                      accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        void onUploadFiles(e.target.files, "video");
                        e.target.value = "";
                      }}
                    />
                    <div className="flex items-center justify-between text-[11px] font-medium text-[var(--ink-soft)]">
                      <span>
                        参考视频（最多 {selectedPreset.maxRefVideos} 条，≤
                        {Math.round(H3_UPLOAD_MAX_BYTES.video / (1024 * 1024))}MB）
                      </span>
                      {refVideos.length < selectedPreset.maxRefVideos ? (
                        <button
                          type="button"
                          disabled={uploadingKind !== null}
                          onClick={() => refVideoInputRef.current?.click()}
                          className="text-[var(--accent)] hover:underline"
                        >
                          {uploadingKind === "video" ? "上传中…" : "+ 上传视频"}
                        </button>
                      ) : null}
                    </div>
                    {refVideos.map((v, idx) => (
                      <div
                        key={`${v.ref}-${idx}`}
                        className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-white px-2.5 py-1.5 text-[11px]"
                      >
                        <button
                          type="button"
                          onClick={() => onInsertAssetTag("video", idx)}
                          className="truncate font-mono text-[var(--accent)] hover:underline"
                        >
                          +@视频{idx + 1} · {v.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveRefVideo(idx)}
                          className="text-[var(--ink-soft)] hover:text-rose-600"
                        >
                          <X className="size-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}

                {selectedPreset.maxRefAudios > 0 ? (
                  <div>
                    <input
                      ref={refAudioInputRef}
                      type="file"
                      accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        void onUploadFiles(e.target.files, "audio");
                        e.target.value = "";
                      }}
                    />
                    <div className="flex items-center justify-between text-[11px] font-medium text-[var(--ink-soft)]">
                      <span className="flex items-center gap-1">
                        <Music className="size-3" /> 参考音频（最多 {selectedPreset.maxRefAudios}{" "}
                        段，≤{Math.round(H3_UPLOAD_MAX_BYTES.audio / (1024 * 1024))}MB）
                      </span>
                      {refAudios.length < selectedPreset.maxRefAudios ? (
                        <button
                          type="button"
                          disabled={uploadingKind !== null}
                          onClick={() => refAudioInputRef.current?.click()}
                          className="text-[var(--accent)] hover:underline"
                        >
                          {uploadingKind === "audio" ? "上传中…" : "+ 上传音频"}
                        </button>
                      ) : null}
                    </div>
                    {refAudios.map((a, idx) => (
                      <div
                        key={`${a.ref}-${idx}`}
                        className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-white px-2.5 py-1.5 text-[11px]"
                      >
                        <button
                          type="button"
                          onClick={() => onInsertAssetTag("audio", idx)}
                          className="truncate font-mono text-[var(--accent)] hover:underline"
                        >
                          +@音频{idx + 1} · {a.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveRefAudio(idx)}
                          className="text-[var(--ink-soft)] hover:text-rose-600"
                        >
                          <X className="size-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* 导演提示词工作台 */}
        <H3PromptDirectorPanel
          textareaRef={ref}
          selectedPreset={selectedPreset}
          prompt={prompt}
          onChangePrompt={onChangePrompt}
          images={images}
          refVideos={refVideos}
          refAudios={refAudios}
          promptAssistAvailable={promptAssistAvailable}
          hasSitePromptAssist={hasSitePromptAssist}
        />

        {/* 固定规格摘要 */}
        <div className="mb-3 flex items-center justify-between rounded-xl border border-[var(--line)]/70 bg-white/65 px-3 py-2 text-xs">
          <span className="text-[var(--ink-soft)]">出片规格</span>
          <span className="font-mono font-semibold text-[var(--ink)]">
            {selectedPreset.defaultSeconds} 秒
            {(selectedPreset.width ?? selectedPreset.canvasWidth) &&
            (selectedPreset.height ?? selectedPreset.canvasHeight)
              ? ` · ${selectedPreset.width ?? selectedPreset.canvasWidth}×${selectedPreset.height ?? selectedPreset.canvasHeight}`
              : ""}
          </span>
        </div>

        {turnstileSlot ? <div className="mb-3">{turnstileSlot}</div> : null}

        {error ? (
          <div className="mb-3">
            <Alert variant="error" onDismiss={onDismissError}>
              {error}
            </Alert>
          </div>
        ) : null}

        <div className="mt-auto pt-2">
          <button
            type="button"
            disabled={!canSubmit}
            onClick={onSubmit}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#5a4a3b] px-4 py-3 text-sm font-semibold text-white shadow-[0_14px_28px_rgba(84,52,29,0.22)] transition hover:-translate-y-0.5 hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? <Sparkles className="size-4 animate-spin" /> : <Send className="size-4" />}
            {!configured
              ? "H3 卡密未配置"
              : quota.totalRemaining < 1
                ? quota.siteDailyLimit > 0 && (quota.siteDailyRemaining ?? 0) <= 0
                  ? "今日全站视频额度已抢完（次日 00:00 刷新）"
                  : quota.dailyLimit > 0
                    ? "今日个人免费次数已用完（无剩余永久次数）"
                    : "视频次数不足（请联系管理员发放）"
                : quota.activeCount >= quota.maxActive
                  ? "已达并发上限，等待出片中…"
                  : `生成 ${selectedPreset.label}（消耗 1 次）`}
          </button>
        </div>
      </aside>
    );
  },
);
