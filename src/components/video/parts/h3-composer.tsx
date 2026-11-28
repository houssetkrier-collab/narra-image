"use client";

/* eslint-disable @next/next/no-img-element */
import {
  ChevronDown,
  ChevronUp,
  Cloud,
  Film,
  ImagePlus,
  Loader2,
  Music,
  RotateCcw,
  Send,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { forwardRef, useEffect, useRef, useState, type ReactNode } from "react";

import { Alert } from "@/components/ui/alert";
import {
  formatPromptAssetTag,
  H3_UPLOAD_MAX_BYTES,
  type H3PresetInfo,
  type VideoQuotaSummary,
} from "@/lib/h3-video/catalog";
import {
  H3_ADULT_MODE_OPTIONS,
  H3_ADULT_QUICK_CHIPS,
  H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT,
  H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS,
  H3_PROMPT_STYLE_OPTIONS,
  type H3AdultMode,
  type H3PromptAssistStage,
  type H3PromptOutputFormat,
  type H3PromptStyleId,
} from "@/lib/h3-video/prompt-assist-shared";
import { cn } from "@/lib/utils";

type UserApiLocalConfig = {
  baseUrl: string;
  model: string;
  apiKey: string;
  systemPrompt: string;
  adultMode: H3AdultMode;
  style: H3PromptStyleId;
  format: H3PromptOutputFormat;
  skipBuiltInAdultInstructions: boolean;
};

const USER_API_STORAGE_KEY = "narra_h3_user_prompt_api_v1";
const MAX_ASSIST_IDEA_LENGTH = 2000;
const DEFAULT_USER_API_LOCAL_CONFIG: UserApiLocalConfig = {
  baseUrl: "",
  model: "",
  apiKey: "",
  systemPrompt: "",
  adultMode: "off",
  style: "cinematic",
  format: "h3_official",
  skipBuiltInAdultInstructions: false,
};

export type UploadedAssetItem = {
  ref: string;
  name: string;
  size: number;
  seconds: number | null;
  previewUrl?: string;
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
      turnstileSlot,
    } = props;

    const [advancedMediaOpen, setAdvancedMediaOpen] = useState(false);
    const [assistOpen, setAssistOpen] = useState(false);
    const [assistIdea, setAssistIdea] = useState("");
    const [assistLoading, setAssistLoading] = useState<H3PromptAssistStage | "test" | null>(null);
    const [assistError, setAssistError] = useState<string | null>(null);
    const [assistNotice, setAssistNotice] = useState<string | null>(null);
    const [draftScript, setDraftScript] = useState("");
    const [previousPrompt, setPreviousPrompt] = useState<string | null>(null);
    const [storedUserApi, setLocalUserApi] = useState<UserApiLocalConfig>();
    const [customSystemPromptOpen, setCustomSystemPromptOpen] = useState(false);
    const assistRequestSeqRef = useRef(0);
    const draftScriptEditSeqRef = useRef(0);

    const {
      baseUrl: userApiBaseUrl,
      model: userApiModel,
      apiKey: userApiKey,
      systemPrompt: userSystemPrompt,
      adultMode: assistAdultMode,
      style: assistStyle,
      format: assistFormat,
      skipBuiltInAdultInstructions,
    } = storedUserApi ?? DEFAULT_USER_API_LOCAL_CONFIG;
    const adultModeEnabled = assistAdultMode !== "off";
    const hasLocalConfig = Boolean(
      userApiBaseUrl || userApiModel || userApiKey || userSystemPrompt || adultModeEnabled ||
        assistStyle !== DEFAULT_USER_API_LOCAL_CONFIG.style ||
        assistFormat !== DEFAULT_USER_API_LOCAL_CONFIG.format || skipBuiltInAdultInstructions,
    );

    useEffect(() => {
      try {
        const raw = window.localStorage.getItem(USER_API_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as Partial<UserApiLocalConfig> | null;
        if (!parsed || typeof parsed !== "object") return;
        setLocalUserApi({
          baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl : "",
          model: typeof parsed.model === "string" ? parsed.model : "",
          apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
          systemPrompt: typeof parsed.systemPrompt === "string" ? parsed.systemPrompt : "",
          adultMode: H3_ADULT_MODE_OPTIONS.find(({ id }) => id === parsed.adultMode)?.id ??
            DEFAULT_USER_API_LOCAL_CONFIG.adultMode,
          style: H3_PROMPT_STYLE_OPTIONS.find(({ id }) => id === parsed.style)?.id ??
            DEFAULT_USER_API_LOCAL_CONFIG.style,
          format: parsed.format === "cn_storyboard" ? parsed.format : DEFAULT_USER_API_LOCAL_CONFIG.format,
          skipBuiltInAdultInstructions: parsed.skipBuiltInAdultInstructions === true,
        });
      } catch {
        // Ignore unavailable or malformed localStorage
      }
    }, []);

    useEffect(() => {
      if (!storedUserApi) return;
      try {
        if (storedUserApi === DEFAULT_USER_API_LOCAL_CONFIG) {
          window.localStorage.removeItem(USER_API_STORAGE_KEY);
        } else {
          window.localStorage.setItem(USER_API_STORAGE_KEY, JSON.stringify(storedUserApi));
        }
      } catch {
        // Keep using in-memory settings when storage is unavailable.
      }
    }, [storedUserApi]);

    function updateLocalConfig(changes: Partial<UserApiLocalConfig>) {
      setLocalUserApi((prev = DEFAULT_USER_API_LOCAL_CONFIG) => {
        const next = { ...prev, ...changes };
        return next;
      });
    }

    function clearLocalConfig() {
      setLocalUserApi(DEFAULT_USER_API_LOCAL_CONFIG);
      setAssistNotice(null);
    }

    function toggleAdultMode() {
      if (adultModeEnabled) {
        updateLocalConfig({ adultMode: "off" });
      } else {
        updateLocalConfig({
          adultMode: "artistic",
          style: assistStyle === "cinematic" ? "sensual" : assistStyle,
        });
      }
    }

    const hasCustomSystemPrompt = Boolean(userSystemPrompt.trim());
    const userApiReady = Boolean(
      userApiBaseUrl.trim() && userApiModel.trim() && userApiKey.trim(),
    );
    const activeUserApi = userApiReady
      ? {
          baseUrl: userApiBaseUrl.trim(),
          model: userApiModel.trim(),
          apiKey: userApiKey.trim(),
          systemPrompt: userSystemPrompt.trim() || undefined,
        }
      : undefined;

    async function handleTestUserApi() {
      setAssistError(null);
      setAssistNotice(null);
      if (!activeUserApi) {
        setAssistError("请先完整填写你自己的 API Base URL、模型名与 API Key");
        return;
      }
      const { baseUrl, model, apiKey } = activeUserApi;
      const reqId = ++assistRequestSeqRef.current;
      setAssistLoading("test");
      try {
        const response = await fetch("/api/video/prompt-assist", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "test",
            userApi: { baseUrl, model, apiKey },
          }),
        });
        if (reqId !== assistRequestSeqRef.current) return;
        const result = (await response.json().catch(() => ({}))) as {
          data?: { ok: true; model: string; latencyMs: number };
          error?: string;
        };
        if (reqId !== assistRequestSeqRef.current) return;
        if (!response.ok || !result.data) {
          setAssistError(result.error || "测试连接失败，请检查地址与密钥");
          return;
        }
        setAssistNotice(`连接成功：${result.data.model}（${result.data.latencyMs}ms）`);
      } catch (err) {
        if (reqId === assistRequestSeqRef.current) {
          setAssistError(err instanceof Error ? err.message : "网络异常，请重试");
        }
      } finally {
        if (reqId === assistRequestSeqRef.current) setAssistLoading(null);
      }
    }

    async function runPromptAssist(stage: H3PromptAssistStage, useMainPrompt = false) {
      setAssistError(null);
      setAssistNotice(null);
      if (!activeUserApi && !hasSitePromptAssist) {
        setAssistOpen(true);
        setAssistError("请先在下方填入你自己的 OpenAI 兼容 API（仅保存在本地浏览器，后台不收录）");
        return;
      }
      const effectiveIdea = assistIdea.trim();
      const effectivePrompt = prompt.trim();
      if (stage === "compile") {
        if (!draftScript.trim()) {
          setAssistError("请先生成或填写中文分镜剧本");
          return;
        }
      } else if (!effectiveIdea && !effectivePrompt) {
        setAssistError("请先在下方输入框写一句画面想法");
        return;
      }

      const reqId = ++assistRequestSeqRef.current;
      const draftSeqAtStart = draftScriptEditSeqRef.current;
      setAssistLoading(stage);
      try {
        const response = await fetch("/api/video/prompt-assist", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "generate",
            userApi: activeUserApi,
            idea: effectiveIdea,
            stage,
            format: assistFormat,
            style: assistStyle,
            adultMode: assistAdultMode,
            skipBuiltInAdultInstructions:
              adultModeEnabled && activeUserApi?.systemPrompt ? skipBuiltInAdultInstructions : undefined,
            modeName: selectedPreset.name,
            currentPrompt: (useMainPrompt || !effectiveIdea) && effectivePrompt ? effectivePrompt : undefined,
            draftScript: stage === "compile" ? draftScript : undefined,
            assetCounts: {
              images: images.length,
              refVideos: refVideos.length,
              refAudios: refAudios.length,
            },
          }),
        });
        if (reqId !== assistRequestSeqRef.current) return;
        const result = (await response.json().catch(() => ({}))) as {
          data?: { prompt: string; stage: H3PromptAssistStage; model: string };
          error?: string;
        };
        if (reqId !== assistRequestSeqRef.current) return;
        if (!response.ok || !result.data?.prompt) {
          setAssistError(result.error || "AI 生成提示词失败，请稍后重试");
          return;
        }

        if (stage === "script") {
          if (draftScriptEditSeqRef.current === draftSeqAtStart) {
            setDraftScript(result.data.prompt);
          }
        } else {
          if (prompt.trim() && prompt !== result.data.prompt) {
            setPreviousPrompt(prompt);
          }
          onChangePrompt(result.data.prompt);
          if (stage === "compile" && draftScriptEditSeqRef.current === draftSeqAtStart) {
            setDraftScript("");
          }
        }
      } catch (err) {
        if (reqId === assistRequestSeqRef.current) {
          setAssistError(err instanceof Error ? err.message : "网络异常，请重试");
        }
      } finally {
        if (reqId === assistRequestSeqRef.current) setAssistLoading(null);
      }
    }

    const imageInputRef = useRef<HTMLInputElement | null>(null);
    const refVideoInputRef = useRef<HTMLInputElement | null>(null);
    const refAudioInputRef = useRef<HTMLInputElement | null>(null);

    return (
      <aside className="flex w-full shrink-0 flex-col border-b border-[var(--line)]/70 bg-[#fffaf2]/78 px-4 py-5 backdrop-blur-md lg:h-full lg:w-[25rem] lg:overflow-y-auto lg:border-b-0 lg:border-r lg:px-5">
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
                （今日 {quota.dailyRemaining}/{quota.dailyLimit} · 永久 {quota.permanentRemaining}）
              </span>
            </span>
            <span className="font-mono text-[11px]">
              并发 {quota.activeCount}/{quota.maxActive}
            </span>
          </div>
        </div>

        {/* 15 秒 + 30 秒四档精选网格 */}
        <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[var(--ink-soft)]">
          <span>选择出片规格（15s 高清 / 30s 长片）</span>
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
                  {preset.width && preset.height ? `${preset.width}×${preset.height}` : ""} · 最多 {preset.maxImages} 图
                </span>
              </button>
            );
          })}
        </div>

        {/* 当前模式说明 */}
        <p className="mb-3 rounded-xl bg-[#f5ece0]/80 px-3 py-2 text-[11px] leading-relaxed text-[var(--ink-soft)]">
          {selectedPreset.description}
        </p>

        {/* 参考图上传区 */}
        {selectedPreset.maxImages > 0 ? (
          <div className="mb-3">
            <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[var(--ink-soft)]">
              <span>参考图（可选，{images.length}/{selectedPreset.maxImages} 张）</span>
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
                    className="group relative overflow-hidden rounded-xl border border-[var(--line)] bg-white"
                  >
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
                      className="absolute right-1 top-1 rounded-full bg-black/65 p-0.5 text-white hover:bg-rose-500"
                    >
                      <X className="size-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onInsertAssetTag("image", idx)}
                      title="点击插入到提示词"
                      className="block w-full truncate bg-[#2b2119]/80 px-1.5 py-0.5 text-center font-mono text-[10px] text-white hover:bg-[var(--accent)]"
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
                        参考视频（最多 {selectedPreset.maxRefVideos} 条，≤{Math.round(H3_UPLOAD_MAX_BYTES.video / (1024 * 1024))}MB）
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
                        <Music className="size-3" /> 参考音频（最多 {selectedPreset.maxRefAudios} 段，≤{Math.round(H3_UPLOAD_MAX_BYTES.audio / (1024 * 1024))}MB）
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

        {/* 提示词 */}
        <div className="mb-3">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
            <label className="text-xs font-semibold text-[var(--ink-soft)]">
              画面与剧情描述
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              {previousPrompt !== null ? (
                <button
                  type="button"
                  onClick={() => {
                    onChangePrompt(previousPrompt);
                    setPreviousPrompt(null);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--ink-soft)] hover:text-[var(--accent)]"
                >
                  <RotateCcw className="size-3" /> 撤销
                </button>
              ) : null}
              {promptAssistAvailable ? (
                <>
                  <button
                    type="button"
                    disabled={assistLoading !== null || (!prompt.trim() && !assistIdea.trim())}
                    onClick={() => void runPromptAssist("direct", Boolean(prompt.trim()))}
                    title="直接根据当前输入框里的一句话，一键扩写为完整 H3 提示词"
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-[11px] font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {assistLoading === "direct" ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <Sparkles className="size-3" />
                    )}
                    {assistLoading === "direct" ? "扩写中…" : "AI 一键扩写"}
                  </button>
                  <button
                    type="button"
                    aria-expanded={assistOpen}
                    onClick={() => setAssistOpen((prev) => !prev)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition",
                      assistOpen
                        ? "border-[var(--accent)] bg-[#fff3e8] text-[var(--accent)]"
                        : "border-[var(--line)] bg-white/80 text-[var(--ink-soft)] hover:border-[var(--accent)] hover:text-[var(--accent)]",
                    )}
                  >
                    <Wand2 className="size-3" />
                    导演设置
                    {adultModeEnabled ? (
                      <span className="rounded-full bg-rose-100 px-1.5 text-[10px] font-semibold text-rose-700">
                        {assistAdultMode === "artistic" ? "18+ 艺术" : "18+ 直白"}
                      </span>
                    ) : null}
                  </button>
                </>
              ) : null}
            </div>
          </div>

          {promptAssistAvailable && !assistOpen && assistError ? (
            <p role="alert" className="mb-1.5 text-[11px] font-medium text-rose-600">{assistError}</p>
          ) : null}

          {promptAssistAvailable && assistOpen ? (
            <div className="mb-2.5 rounded-xl border border-[#e3cdb4] bg-[#fff5e8]/90 p-3">
              {/* 用户自带 API 配置（仅存浏览器 localStorage，后台不收录） */}
              <div className="mb-2.5 rounded-lg border border-[#e6d5bf] bg-white/85 p-2.5">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1">
                  <span className="text-[11px] font-semibold text-[var(--ink)]">
                    我的写词 API（OpenAI 兼容）
                  </span>
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                    仅存本地浏览器 · 后台不收录
                  </span>
                </div>
                <div className="grid gap-1.5">
                  <input
                    type="url"
                    value={userApiBaseUrl}
                    onChange={(e) => updateLocalConfig({ baseUrl: e.target.value })}
                    placeholder="HTTPS Base URL，如 https://api.deepseek.com/v1"
                    className="w-full rounded-md border border-[var(--line)] bg-white px-2 py-1 font-mono text-[11px] text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={userApiModel}
                      onChange={(e) => updateLocalConfig({ model: e.target.value })}
                      placeholder="模型名，如 deepseek-chat"
                      className="w-full rounded-md border border-[var(--line)] bg-white px-2 py-1 font-mono text-[11px] text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    />
                    <input
                      type="password"
                      value={userApiKey}
                      onChange={(e) => updateLocalConfig({ apiKey: e.target.value })}
                      placeholder="API Key (sk-...)"
                      className="w-full rounded-md border border-[var(--line)] bg-white px-2 py-1 font-mono text-[11px] text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                  <span className="text-[var(--ink-soft)]">
                    {userApiReady
                      ? "已就绪：将使用你自己的 API 实时生成，服务器不留存任何密钥。"
                      : hasSitePromptAssist
                        ? "留空将使用站点公共通道，填写后优先走你自己的 API。"
                        : "填好后直接关闭面板，在下方输入一句话点「AI 一键扩写」即可。"}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={assistLoading !== null || !userApiReady}
                      onClick={() => void handleTestUserApi()}
                      className="font-semibold text-[var(--accent)] hover:underline disabled:opacity-45"
                    >
                      {assistLoading === "test" ? "测试中…" : "测试连接"}
                    </button>
                    {hasLocalConfig ? (
                      <button
                        type="button"
                        onClick={clearLocalConfig}
                        className="text-[var(--ink-soft)] hover:text-rose-600"
                      >
                        清除本地配置
                      </button>
                    ) : null}
                  </div>
                </div>
                {assistNotice ? (
                  <p className="mt-1 text-[10px] font-medium text-emerald-700">{assistNotice}</p>
                ) : null}
                <div className="mt-2 border-t border-[var(--line)] pt-1">
                  <button
                    type="button"
                    aria-expanded={customSystemPromptOpen}
                    onClick={() => setCustomSystemPromptOpen((open) => !open)}
                    className="flex min-h-8 w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-md text-left text-[11px] font-semibold text-[var(--ink)] hover:text-[var(--accent)]"
                  >
                    <span className="inline-flex items-center gap-1">
                      {customSystemPromptOpen ? (
                        <ChevronUp aria-hidden="true" className="size-3 shrink-0" />
                      ) : (
                        <ChevronDown aria-hidden="true" className="size-3 shrink-0" />
                      )}
                      自定义 System Prompt（选填）
                    </span>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-medium",
                        hasCustomSystemPrompt
                          ? "bg-amber-100 text-amber-800"
                          : "bg-[var(--line)]/35 text-[var(--ink-soft)]",
                      )}
                    >
                      {hasCustomSystemPrompt ? "已自定义" : "当前用默认模板"}
                    </span>
                  </button>
                  {customSystemPromptOpen ? (
                    <div className="mt-1 grid gap-1">
                      <textarea
                        aria-label="自定义 System Prompt（选填）"
                        rows={3}
                        maxLength={H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS}
                        value={userSystemPrompt}
                        onChange={(e) => updateLocalConfig({ systemPrompt: e.target.value })}
                        placeholder="留空使用默认 MiniMax H3 导演模板；填写后仅保存在本地浏览器 localStorage，后台不收录，请求时覆盖默认基础导演指令（仍会自动保留 H3 分镜格式与素材标签对齐）。"
                        className="w-full resize-y rounded-md border border-[var(--line)] bg-white px-2 py-1.5 text-[11px] leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                      />
                      <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--ink-soft)]">
                        <span className="tabular-nums">{userSystemPrompt.length}/{H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS}</span>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => updateLocalConfig({ systemPrompt: H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT })}
                            className="font-semibold text-[var(--accent)] hover:underline"
                          >
                            载入默认模板
                          </button>
                          {userSystemPrompt ? (
                            <button
                              type="button"
                              onClick={() => updateLocalConfig({ systemPrompt: "" })}
                              className="font-semibold text-[var(--accent)] hover:underline"
                            >
                              恢复默认
                            </button>
                          ) : null}
                        </div>
                      </div>
                      {hasCustomSystemPrompt && adultModeEnabled ? (
                        <label className="mt-1 flex items-start gap-1.5 text-[11px] leading-relaxed text-[var(--ink)]">
                          <input
                            type="checkbox"
                            checked={skipBuiltInAdultInstructions}
                            onChange={(e) => updateLocalConfig({ skipBuiltInAdultInstructions: e.target.checked })}
                            className="mt-0.5 size-3.5 shrink-0 accent-rose-600"
                          />
                          <span>跳过内置 18+ 附加段，完全由自定义 Prompt 控制风格（保留 H3 分镜与 @图片 绑定）</span>
                        </label>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-[11px] font-semibold text-[var(--ink)]">
                  AI 导演写词（自动对齐 {selectedPreset.defaultSeconds}s 与已传素材）
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="inline-flex rounded-full border border-[var(--line)] bg-white p-0.5 text-[10px] font-semibold">
                    <button
                      type="button"
                      aria-pressed={assistFormat === "h3_official"}
                      onClick={() => updateLocalConfig({ format: "h3_official" })}
                      className={cn(
                        "rounded-full px-2 py-0.5 transition",
                        assistFormat === "h3_official"
                          ? "bg-[#5a4a3b] text-white"
                          : "text-[var(--ink-soft)] hover:text-[var(--ink)]",
                      )}
                    >
                      官方 H3 结构
                    </button>
                    <button
                      type="button"
                      aria-pressed={assistFormat === "cn_storyboard"}
                      onClick={() => updateLocalConfig({ format: "cn_storyboard" })}
                      className={cn(
                        "rounded-full px-2 py-0.5 transition",
                        assistFormat === "cn_storyboard"
                          ? "bg-[#5a4a3b] text-white"
                          : "text-[var(--ink-soft)] hover:text-[var(--ink)]",
                      )}
                    >
                      中文分镜
                    </button>
                  </div>
                  <button
                    type="button"
                    aria-label="18+ 成人向扩写"
                    aria-pressed={adultModeEnabled}
                    onClick={toggleAdultMode}
                    className={cn(
                      "inline-flex items-center whitespace-nowrap rounded-full border px-2 py-1 text-[10px] font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]",
                      adultModeEnabled
                        ? "border-rose-400 bg-rose-50 text-rose-700"
                        : "border-[var(--line)] bg-white text-[var(--ink-soft)] hover:border-[var(--accent)] hover:text-[var(--ink)]",
                    )}
                  >
                    18+ 成人向
                  </button>
                </div>
              </div>

              {adultModeEnabled ? (
                <div className="mb-2 grid gap-1.5 rounded-lg border border-rose-200 bg-rose-50/90 p-2 text-rose-800">
                  <div className="flex flex-wrap gap-1">
                    {H3_ADULT_MODE_OPTIONS.filter(({ id }) => id !== "off").map(({ id, label }) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={assistAdultMode === id}
                        onClick={() => updateLocalConfig({ adultMode: id })}
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-[11px] font-semibold transition",
                          assistAdultMode === id
                            ? "border-rose-700 bg-rose-700 text-white"
                            : "border-rose-200 bg-white hover:border-rose-400",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] leading-relaxed">
                    {assistAdultMode === "artistic"
                      ? "用光影、剪影和眼神刻画成年角色之间自愿的亲密感。"
                      : "直接描写成年角色自愿的亲密互动，细化动作和同期声。"}
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {H3_ADULT_QUICK_CHIPS.map((chip) => {
                      const before = assistIdea.trimEnd();
                      const nextIdea = before ? `${before}\n${chip.text}` : chip.text;
                      const alreadyAdded = assistIdea.includes(chip.text);
                      return (
                        <button
                          key={chip.id}
                          type="button"
                          disabled={alreadyAdded || nextIdea.length > MAX_ASSIST_IDEA_LENGTH}
                          onClick={() => setAssistIdea(nextIdea)}
                          className="rounded-full border border-rose-200 bg-white px-2 py-0.5 text-[10px] transition enabled:hover:border-rose-400 disabled:opacity-50"
                        >
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className="mb-2 flex flex-wrap gap-1">
                {H3_PROMPT_STYLE_OPTIONS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={assistStyle === item.id}
                    onClick={() => updateLocalConfig({ style: item.id })}
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-[10px] font-medium transition",
                      assistStyle === item.id
                        ? "border-[var(--accent)] bg-white text-[var(--accent)]"
                        : "border-transparent bg-white/60 text-[var(--ink-soft)] hover:bg-white",
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <textarea
                value={assistIdea}
                onChange={(e) => setAssistIdea(e.target.value)}
                maxLength={MAX_ASSIST_IDEA_LENGTH}
                rows={2}
                placeholder={
                  adultModeEnabled
                    ? "例如：雨夜窗边，两位成年角色相视靠近，暖色侧光下慢推眼神特写，留出雨声和轻缓呼吸。"
                    : "说一句你的需求，如：雨夜霓虹巷口，@图片1 回头拔刀对峙，节奏紧凑带雷雨声和一句冷酷中文台词"
                }
                className="w-full resize-none rounded-lg border border-[var(--line)] bg-white px-2.5 py-2 text-xs leading-5 text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />

              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={assistLoading !== null}
                  onClick={() => void runPromptAssist("direct", false)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#5a4a3b] px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[var(--accent)] disabled:opacity-50"
                >
                  {assistLoading === "direct" ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : (
                    <Sparkles className="size-3" />
                  )}
                  一步生成
                </button>
                <button
                  type="button"
                  disabled={assistLoading !== null}
                  onClick={() => void runPromptAssist("script", false)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[var(--ink)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                >
                  {assistLoading === "script" ? <Loader2 className="size-3 animate-spin" /> : null}
                  先出中文剧本
                </button>
                {prompt.trim() ? (
                  <button
                    type="button"
                    disabled={assistLoading !== null}
                    onClick={() => void runPromptAssist("direct", true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[var(--ink-soft)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                  >
                    润色当前词
                  </button>
                ) : null}
              </div>

              {draftScript ? (
                <div className="mt-2.5 rounded-lg border border-[#dec7ac] bg-white p-2">
                  <div className="mb-1 flex items-center justify-between text-[10px] font-semibold text-[var(--ink-soft)]">
                    <span>第一阶段 · 中文分镜剧本（可先修改再编译）</span>
                    <button
                      type="button"
                      onClick={() => {
                        draftScriptEditSeqRef.current++;
                        setDraftScript("");
                      }}
                      className="text-[var(--ink-soft)] hover:text-rose-600"
                    >
                      清空
                    </button>
                  </div>
                  <textarea
                    value={draftScript}
                    onChange={(e) => {
                      draftScriptEditSeqRef.current++;
                      setDraftScript(e.target.value);
                    }}
                    rows={4}
                    maxLength={4000}
                    className="w-full resize-y rounded border border-[var(--line)]/70 bg-[#fffcf8] p-2 text-[11px] leading-5 text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    disabled={assistLoading !== null}
                    onClick={() => void runPromptAssist("compile", false)}
                    className="mt-1.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[11px] font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                  >
                    {assistLoading === "compile" ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <Wand2 className="size-3" />
                    )}
                    确认剧本并编译填入提示词框
                  </button>
                </div>
              ) : null}

              {assistError ? (
                <p role="alert" className="mt-2 text-[11px] font-medium text-rose-600">{assistError}</p>
              ) : null}
            </div>
          ) : null}

          <textarea
            ref={ref}
            value={prompt}
            maxLength={4000}
            onChange={(e) => onChangePrompt(e.target.value)}
            placeholder="描述画面主体、剧情节奏、镜头运动与中文对白/音效；带参考图时可点图片下方标签插入 @图片1…"
            rows={5}
            className="min-h-[112px] w-full resize-none rounded-xl border border-[var(--line)] bg-white/85 px-3 py-2.5 text-sm leading-6 text-[var(--ink)] outline-none placeholder:text-[#8d7d6f]/70 focus:border-[var(--accent)]"
          />
          <div className="mt-1 flex justify-end font-mono text-[10px] text-[var(--ink-soft)]/75">
            {prompt.length} / 4000
          </div>
        </div>

        {/* 固定规格摘要 */}
        <div className="mb-3 flex items-center justify-between rounded-xl border border-[var(--line)]/70 bg-white/65 px-3 py-2 text-xs">
          <span className="text-[var(--ink-soft)]">出片规格</span>
          <span className="font-mono font-semibold text-[var(--ink)]">
            {selectedPreset.defaultSeconds} 秒 · {selectedPreset.width}×{selectedPreset.height}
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
                ? "视频次数不足（请联系管理员发放）"
                : quota.activeCount >= quota.maxActive
                  ? "已达并发上限，等待出片中…"
                  : `生成 ${selectedPreset.label}（消耗 1 次）`}
          </button>
        </div>
      </aside>
    );
  },
);
