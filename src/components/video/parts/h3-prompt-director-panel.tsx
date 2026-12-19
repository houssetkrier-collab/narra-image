"use client";

import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Bug,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Copy,
  Eye,
  FileText,
  KeyRound,
  Library,
  Loader2,
  RotateCcw,
  ScanEye,
  Scissors,
  Sparkles,
  Square,
  Wand2,
  Wrench,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type Ref } from "react";

import type { H3PresetInfo } from "@/lib/h3-video/catalog";
import type { H3PromptAssistDebugSnapshot } from "@/lib/h3-video/prompt-assist";
import {
  H3_ADULT_MODE_OPTIONS,
  H3_ADULT_QUICK_CHIPS,
  H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT,
  H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS,
  H3_MAX_EXTRA_DIRECTOR_NOTE_CHARS,
  H3_MAX_PROMPT_CHARS,
  H3_MAX_SUBJECT_BIBLE_CHARS,
  H3_MAX_VISION_IMAGES,
  H3_PROMPT_DIALOGUE_OPTIONS,
  H3_PROMPT_FIDELITY_OPTIONS,
  H3_PROMPT_FORMAT_OPTIONS,
  H3_PROMPT_POV_OPTIONS,
  H3_PROMPT_STYLE_OPTIONS,
  H3_QUICK_REFINE_PRESETS,
  type H3AdultMode,
  type H3PromptAssetMeta,
  type H3PromptAssistStage,
  type H3PromptDialogueMode,
  type H3PromptFidelity,
  type H3PromptOutputFormat,
  type H3PromptPov,
  type H3PromptStyleId,
} from "@/lib/h3-video/prompt-assist-shared";
import {
  isH3DirectorPrompt,
  lintH3DirectorPrompt,
  parseH3DirectorPrompt,
} from "@/lib/h3-video/prompt-director";
import {
  H3_DIRECTOR_RECIPE_CATEGORIES,
  H3_DIRECTOR_RECIPES,
  type H3DirectorRecipe,
  type H3DirectorRecipeCategory,
} from "@/lib/h3-video/prompt-recipes";
import { cn } from "@/lib/utils";

import type { UploadedAssetItem } from "./h3-composer";
import { prepareVisionAttachments } from "./h3-vision-client";

type DirectorLocalConfig = {
  baseUrl: string;
  model: string;
  apiKey: string;
  systemPrompt: string;
  omitTemperature: boolean;
  maxTokens: string;
  adultMode: H3AdultMode;
  style: H3PromptStyleId;
  format: H3PromptOutputFormat;
  fidelity: H3PromptFidelity;
  pov: H3PromptPov;
  dialogueMode: H3PromptDialogueMode;
  visionEnabled: boolean;
  subjectBible: string;
  extraDirectorNote: string;
  skipBuiltInAdultInstructions: boolean;
};

const STORAGE_KEY = "narra_h3_user_prompt_api_v1";
const MAX_UNDO_DEPTH = 12;

const DEFAULT_CONFIG: DirectorLocalConfig = {
  baseUrl: "",
  model: "",
  apiKey: "",
  systemPrompt: "",
  omitTemperature: false,
  maxTokens: "",
  adultMode: "off",
  style: "cinematic",
  format: "h3_official",
  fidelity: "expand",
  pov: "auto",
  dialogueMode: "keep",
  visionEnabled: false,
  subjectBible: "",
  extraDirectorNote: "",
  skipBuiltInAdultInstructions: false,
};

const configListeners = new Set<() => void>();
let cachedRawConfig: string | null | undefined;
let cachedParsedConfig: DirectorLocalConfig = DEFAULT_CONFIG;

function parseDirectorLocalConfig(raw: string | null): DirectorLocalConfig {
  if (!raw) return DEFAULT_CONFIG;
  try {
    const parsed = JSON.parse(raw) as Partial<DirectorLocalConfig> | null;
    if (!parsed || typeof parsed !== "object") return DEFAULT_CONFIG;
    return {
      baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl : "",
      model: typeof parsed.model === "string" ? parsed.model : "",
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
      systemPrompt: typeof parsed.systemPrompt === "string" ? parsed.systemPrompt : "",
      omitTemperature: parsed.omitTemperature === true,
      maxTokens: typeof parsed.maxTokens === "string" ? parsed.maxTokens : "",
      adultMode:
        H3_ADULT_MODE_OPTIONS.find(({ id }) => id === parsed.adultMode)?.id ??
        DEFAULT_CONFIG.adultMode,
      style:
        H3_PROMPT_STYLE_OPTIONS.find(({ id }) => id === parsed.style)?.id ??
        DEFAULT_CONFIG.style,
      format:
        H3_PROMPT_FORMAT_OPTIONS.find(({ id }) => id === parsed.format)?.id ??
        DEFAULT_CONFIG.format,
      fidelity:
        H3_PROMPT_FIDELITY_OPTIONS.find(({ id }) => id === parsed.fidelity)?.id ??
        DEFAULT_CONFIG.fidelity,
      pov:
        H3_PROMPT_POV_OPTIONS.find(({ id }) => id === parsed.pov)?.id ?? DEFAULT_CONFIG.pov,
      dialogueMode:
        H3_PROMPT_DIALOGUE_OPTIONS.find(({ id }) => id === parsed.dialogueMode)?.id ??
        DEFAULT_CONFIG.dialogueMode,
      visionEnabled: parsed.visionEnabled === true,
      subjectBible: typeof parsed.subjectBible === "string" ? parsed.subjectBible : "",
      extraDirectorNote:
        typeof parsed.extraDirectorNote === "string" ? parsed.extraDirectorNote : "",
      skipBuiltInAdultInstructions: parsed.skipBuiltInAdultInstructions === true,
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

function getDirectorConfigSnapshot(): DirectorLocalConfig {
  if (typeof window === "undefined") return DEFAULT_CONFIG;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw !== cachedRawConfig) {
      cachedRawConfig = raw;
      cachedParsedConfig = parseDirectorLocalConfig(raw);
    }
    return cachedParsedConfig;
  } catch {
    return cachedParsedConfig;
  }
}

function getServerDirectorConfigSnapshot(): DirectorLocalConfig {
  return DEFAULT_CONFIG;
}

function subscribeDirectorConfig(listener: () => void): () => void {
  configListeners.add(listener);
  if (typeof window === "undefined") {
    return () => {
      configListeners.delete(listener);
    };
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === STORAGE_KEY) {
      cachedRawConfig = undefined;
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    configListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function writeDirectorConfig(next: DirectorLocalConfig) {
  cachedParsedConfig = next;
  if (typeof window !== "undefined") {
    try {
      if (next === DEFAULT_CONFIG) {
        window.localStorage.removeItem(STORAGE_KEY);
        cachedRawConfig = null;
      } else {
        const serialized = JSON.stringify(next);
        window.localStorage.setItem(STORAGE_KEY, serialized);
        cachedRawConfig = serialized;
      }
    } catch {
      // Keep in-memory config when storage is unavailable
    }
  }
  configListeners.forEach((listener) => listener());
}

type StreamPhaseState = {
  stage: H3PromptAssistStage;
  phase: "connecting" | "thinking" | "writing";
  chars: number;
  thinkingChars: number;
  preview: string;
};

type H3PromptDirectorPanelProps = {
  textareaRef?: Ref<HTMLTextAreaElement>;
  selectedPreset: H3PresetInfo;
  prompt: string;
  onChangePrompt: (value: string) => void;
  images: UploadedAssetItem[];
  refVideos: UploadedAssetItem[];
  refAudios: UploadedAssetItem[];
  promptAssistAvailable: boolean;
  hasSitePromptAssist: boolean;
};

export function H3PromptDirectorPanel({
  textareaRef,
  selectedPreset,
  prompt,
  onChangePrompt,
  images,
  refVideos,
  refAudios,
  promptAssistAvailable,
  hasSitePromptAssist,
}: H3PromptDirectorPanelProps) {
  const config = useSyncExternalStore(
    subscribeDirectorConfig,
    getDirectorConfigSnapshot,
    getServerDirectorConfigSnapshot,
  );
  const [panelOpen, setPanelOpen] = useState(false);
  const [recipeBoxOpen, setRecipeBoxOpen] = useState(false);
  const [recipeCategory, setRecipeCategory] = useState<"all" | H3DirectorRecipeCategory>("all");
  const [apiBoxOpen, setApiBoxOpen] = useState(false);
  const [bibleBoxOpen, setBibleBoxOpen] = useState(false);
  const [customSystemOpen, setCustomSystemOpen] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [debugOpen, setDebugOpen] = useState(false);

  const [assistLoading, setAssistLoading] = useState<H3PromptAssistStage | "test" | null>(null);
  const [streamState, setStreamState] = useState<StreamPhaseState | null>(null);
  const [assistError, setAssistError] = useState<string | null>(null);
  const [assistNotice, setAssistNotice] = useState<string | null>(null);
  const [lastTruncated, setLastTruncated] = useState<string | null>(null);
  const [lastDebug, setLastDebug] = useState<H3PromptAssistDebugSnapshot | null>(null);
  const [copiedDebug, setCopiedDebug] = useState(false);

  const [draftScript, setDraftScript] = useState("");
  const [refineInput, setRefineInput] = useState("");
  const [undoStack, setUndoStack] = useState<string[]>([]);

  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const draftEditSeqRef = useRef(0);
  const latestPromptRef = useRef(prompt);
  useEffect(() => {
    latestPromptRef.current = prompt;
  }, [prompt]);

  const adultModeEnabled = config.adultMode !== "off";
  const hasCustomSystemPrompt = Boolean(config.systemPrompt.trim());
  const userApiReady = Boolean(
    config.baseUrl.trim() && config.model.trim() && config.apiKey.trim(),
  );

  const hasAnySavedConfig = Boolean(
    config.baseUrl ||
      config.model ||
      config.apiKey ||
      config.systemPrompt ||
      config.omitTemperature ||
      config.maxTokens ||
      adultModeEnabled ||
      config.style !== DEFAULT_CONFIG.style ||
      config.format !== DEFAULT_CONFIG.format ||
      config.fidelity !== DEFAULT_CONFIG.fidelity ||
      config.pov !== DEFAULT_CONFIG.pov ||
      config.dialogueMode !== DEFAULT_CONFIG.dialogueMode ||
      config.visionEnabled ||
      config.subjectBible ||
      config.extraDirectorNote ||
      config.skipBuiltInAdultInstructions,
  );

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  function updateConfig(changes: Partial<DirectorLocalConfig>) {
    writeDirectorConfig({ ...getDirectorConfigSnapshot(), ...changes });
  }

  function clearAllConfig() {
    writeDirectorConfig(DEFAULT_CONFIG);
    setAssistNotice(null);
  }

  function toggleAdultMode() {
    if (adultModeEnabled) {
      updateConfig({ adultMode: "off" });
    } else {
      updateConfig({
        adultMode: "artistic",
        style: config.style === "cinematic" ? "sensual" : config.style,
      });
    }
  }

  function pushUndo(previous: string) {
    if (!previous.trim()) return;
    setUndoStack((prev) => {
      if (prev[prev.length - 1] === previous) return prev;
      return [...prev.slice(-(MAX_UNDO_DEPTH - 1)), previous];
    });
  }

  function handleUndo() {
    if (undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setLastTruncated(null);
    onChangePrompt(last);
  }

  function stopGeneration() {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    requestSeqRef.current++;
    setAssistLoading(null);
    setStreamState(null);
    setAssistNotice("已停止生成（原提示词保持不变）");
  }

  const parsedMaxTokens = useMemo(() => {
    const raw = config.maxTokens.trim();
    if (!raw) return null;
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 512) return null;
    return Math.min(32_768, Math.floor(num));
  }, [config.maxTokens]);

  const activeUserApi = userApiReady
    ? {
        baseUrl: config.baseUrl.trim(),
        model: config.model.trim(),
        apiKey: config.apiKey.trim(),
        systemPrompt: config.systemPrompt.trim() || undefined,
        omitTemperature: config.omitTemperature,
        maxTokens: parsedMaxTokens,
      }
    : undefined;

  const assetCounts = useMemo(
    () => ({
      images: images.length,
      refVideos: refVideos.length,
      refAudios: refAudios.length,
    }),
    [images.length, refVideos.length, refAudios.length],
  );

  const assetMetaList = useMemo<H3PromptAssetMeta[]>(
    () => [
      ...images.map((item, idx) => ({
        kind: "image" as const,
        index: idx + 1,
        role: item.role || "character",
        note: item.note?.trim() || undefined,
        name: item.name,
      })),
      ...refVideos.map((item, idx) => ({
        kind: "video" as const,
        index: idx + 1,
        role: "运镜/动作参考",
        name: item.name,
      })),
      ...refAudios.map((item, idx) => ({
        kind: "audio" as const,
        index: idx + 1,
        role: "音色/音频参考",
        name: item.name,
      })),
    ],
    [images, refVideos, refAudios],
  );

  const isCompiledDirector = useMemo(() => isH3DirectorPrompt(prompt), [prompt]);

  const liveLint = useMemo(
    () =>
      lintH3DirectorPrompt(prompt, {
        seconds: selectedPreset.defaultSeconds || 15,
        format: config.format,
        assetCounts,
        presetFamily: selectedPreset.family,
      }),
    [prompt, selectedPreset.defaultSeconds, selectedPreset.family, config.format, assetCounts],
  );

  const parsedTimeline = useMemo(
    () => (prompt.trim() ? parseH3DirectorPrompt(prompt) : null),
    [prompt],
  );

  const showDirectorFeedback =
    Boolean(prompt.trim()) && (isCompiledDirector || (parsedTimeline?.subParts.length ?? 0) > 0 || Boolean(lastTruncated));

  async function handleTestUserApi() {
    setAssistError(null);
    setAssistNotice(null);
    if (!activeUserApi) {
      setAssistError("请先完整填写你自己的 API Base URL、模型名与 API Key");
      return;
    }
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const reqId = ++requestSeqRef.current;
    setAssistLoading("test");
    try {
      const response = await fetch("/api/video/prompt-assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "test",
          userApi: {
            baseUrl: activeUserApi.baseUrl,
            model: activeUserApi.model,
            apiKey: activeUserApi.apiKey,
            omitTemperature: activeUserApi.omitTemperature,
          },
        }),
        signal: controller.signal,
      });
      if (reqId !== requestSeqRef.current) return;
      const result = (await response.json().catch(() => ({}))) as {
        data?: { ok: true; model: string; latencyMs: number };
        error?: string;
      };
      if (reqId !== requestSeqRef.current) return;
      if (!response.ok || !result.data) {
        setAssistError(result.error || "测试连接失败，请检查地址与密钥");
        return;
      }
      setAssistNotice(`连接成功：${result.data.model}（${result.data.latencyMs}ms）`);
    } catch (err) {
      if (controller.signal.aborted || reqId !== requestSeqRef.current) return;
      setAssistError(err instanceof Error ? err.message : "网络异常，请重试");
    } finally {
      if (reqId === requestSeqRef.current) {
        abortControllerRef.current = null;
        setAssistLoading(null);
      }
    }
  }

  async function runAssist(
    stage: H3PromptAssistStage,
    options: { refineInstruction?: string } = {},
  ) {
    setAssistError(null);
    setAssistNotice(null);

    if (!activeUserApi && !hasSitePromptAssist) {
      setPanelOpen(true);
      setApiBoxOpen(true);
      setAssistError("请先在「我的写词 API」填入你自己的 OpenAI 兼容 API（仅存本地浏览器）");
      return;
    }

    const effectivePrompt = prompt.trim();
    if (stage === "analyze_vision") {
      if (images.length === 0) {
        setAssistError("请先上传至少 1 张参考图，再提取角色视觉档案");
        return;
      }
    } else if (stage === "compile") {
      if (!draftScript.trim()) {
        setAssistError("请先生成或填写中文分镜剧本再编译");
        return;
      }
    } else if (stage === "continue" || stage === "refine") {
      if (!effectivePrompt) {
        setAssistError("请先在主框生成或填写提示词后再微调");
        return;
      }
    } else if (!effectivePrompt) {
      setAssistError("请先在主提示词框写一句画面想法，再点「AI 导演编排」");
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const reqId = ++requestSeqRef.current;
    const draftSeqAtStart = draftEditSeqRef.current;
    setAssistLoading(stage);
    setStreamState({
      stage,
      phase: "connecting",
      chars: 0,
      thinkingChars: 0,
      preview: "",
    });

    try {
      let visionImages = undefined;
      let visionOverflowNote = "";
      if (
        (stage === "analyze_vision" || config.visionEnabled) &&
        images.length > 0 &&
        stage !== "continue"
      ) {
        const prepared = await prepareVisionAttachments(images, selectedPreset);
        if (reqId !== requestSeqRef.current) return;
        if (prepared.attachments.length > 0) {
          visionImages = prepared.attachments;
        }
        if (prepared.skippedOverflow > 0) {
          visionOverflowNote = `（视觉看图附带前 ${H3_MAX_VISION_IMAGES} 张，其余以文字用途映射）`;
        }
      }
      if (stage === "analyze_vision" && (!visionImages || visionImages.length === 0)) {
        setAssistError("当前参考图缺少本地原图数据，请重新选择图片后再提取视觉档案");
        return;
      }

      const payload = {
        action: "generate" as const,
        stream: true,
        userApi: activeUserApi,
        idea: stage === "direct" || stage === "script" ? effectivePrompt : "",
        stage,
        format: config.format,
        style: config.style,
        fidelity: config.fidelity,
        pov: config.pov,
        dialogueMode: config.dialogueMode,
        adultMode: config.adultMode,
        skipBuiltInAdultInstructions:
          adultModeEnabled && activeUserApi?.systemPrompt
            ? config.skipBuiltInAdultInstructions
            : undefined,
        modeName: selectedPreset.name,
        currentPrompt:
          stage === "refine" || stage === "continue"
            ? effectivePrompt
            : stage === "direct" && isCompiledDirector
              ? effectivePrompt
              : undefined,
        draftScript: stage === "compile" ? draftScript : undefined,
        subjectBible: config.subjectBible.trim() || undefined,
        extraDirectorNote: config.extraDirectorNote.trim() || undefined,
        refineInstruction: options.refineInstruction?.trim() || undefined,
        assetCounts,
        assets: assetMetaList,
        visionImages,
      };

      const response = await fetch("/api/video/prompt-assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (reqId !== requestSeqRef.current) return;

      const contentType = response.headers.get("content-type") ?? "";
      if (!response.ok || !contentType.includes("text/event-stream")) {
        const fallback = (await response.json().catch(() => ({}))) as {
          data?: {
            prompt: string;
            model: string;
            finishReason?: string;
            truncated?: boolean;
            strippedTags?: string[];
            debug?: H3PromptAssistDebugSnapshot;
          };
          error?: string;
        };
        if (!response.ok || !fallback.data?.prompt) {
          setAssistError(fallback.error || "AI 生成提示词失败，请稍后重试");
          return;
        }
        applyFinalResult(stage, draftSeqAtStart, fallback.data, visionOverflowNote);
        return;
      }

      if (!response.body) {
        setAssistError("未收到流式响应，请重试");
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      let currentEvent = "message";
      let receivedDone = false;

      const handleEvent = (eventName: string, rawData: string) => {
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(rawData) as Record<string, unknown>;
        } catch {
          return;
        }
        if (eventName === "progress") {
          setStreamState((prev) =>
            prev
              ? {
                  ...prev,
                  phase: parsed.phase === "thinking" ? "thinking" : "writing",
                  chars: typeof parsed.chars === "number" ? parsed.chars : prev.chars,
                  thinkingChars:
                    typeof parsed.thinkingChars === "number"
                      ? parsed.thinkingChars
                      : prev.thinkingChars,
                }
              : prev,
          );
        } else if (eventName === "delta") {
          const text = typeof parsed.text === "string" ? parsed.text : "";
          if (text) {
            setStreamState((prev) =>
              prev
                ? {
                    ...prev,
                    phase: "writing",
                    preview: (prev.preview + text).slice(-600),
                  }
                : prev,
            );
          }
        } else if (eventName === "error") {
          receivedDone = true;
          setAssistError(
            typeof parsed.error === "string" ? parsed.error : "AI 生成提示词失败，请重试",
          );
        } else if (eventName === "done") {
          receivedDone = true;
          if (typeof parsed.prompt === "string" && parsed.prompt) {
            applyFinalResult(
              stage,
              draftSeqAtStart,
              parsed as {
                prompt: string;
                model: string;
                finishReason?: string;
                truncated?: boolean;
                strippedTags?: string[];
                debug?: H3PromptAssistDebugSnapshot;
              },
              visionOverflowNote,
            );
          }
        }
      };

      try {
        const processLines = (lines: string[]) => {
          for (const line of lines) {
            if (!line.trim()) {
              currentEvent = "message";
              continue;
            }
            if (line.startsWith("event:")) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              handleEvent(currentEvent, line.slice(5).trim());
            }
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (reqId !== requestSeqRef.current) {
            void reader.cancel().catch(() => undefined);
            return;
          }
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? "";
          processLines(lines);
        }
        const tail = decoder.decode();
        if (tail) buffer += tail;
        if (buffer.trim()) {
          processLines(buffer.split(/\r?\n/));
        }
      } finally {
        reader.releaseLock();
      }

      if (!receivedDone && reqId === requestSeqRef.current) {
        setAssistError("流式连接意外中断，已保留原提示词，请重试");
      }
    } catch (err) {
      if (controller.signal.aborted || reqId !== requestSeqRef.current) return;
      setAssistError(err instanceof Error ? err.message : "网络异常，请重试");
    } finally {
      if (reqId === requestSeqRef.current) {
        abortControllerRef.current = null;
        setAssistLoading(null);
        setStreamState(null);
      }
    }
  }

  function applyFinalResult(
    stage: H3PromptAssistStage,
    draftSeqAtStart: number,
    data: {
      prompt: string;
      model: string;
      finishReason?: string;
      truncated?: boolean;
      strippedTags?: string[];
      debug?: H3PromptAssistDebugSnapshot;
    },
    visionOverflowNote: string,
  ) {
    if (data.debug) {
      setLastDebug(data.debug);
    }

    if (stage === "analyze_vision") {
      updateConfig({ subjectBible: data.prompt.slice(0, H3_MAX_SUBJECT_BIBLE_CHARS) });
      setPanelOpen(true);
      setBibleBoxOpen(true);
      setAssistNotice(
        `已从参考图提取视觉档案并写入 Subject Bible（${data.model}），后续可关闭看图直接用纯文本模型迭代。${visionOverflowNote}`,
      );
      return;
    }

    if (stage === "script") {
      if (draftEditSeqRef.current === draftSeqAtStart) {
        setDraftScript(data.prompt);
      }
      setPanelOpen(true);
      setAssistNotice(
        data.truncated
          ? `中文剧本达到长度上限（${data.finishReason}），可手动微调或调大 max_tokens。`
          : `中文分镜剧本已生成（${data.model}），核对修改后点击下方「编译为 H3 执行词」。${visionOverflowNote}`,
      );
      return;
    }

    const currentLatestPrompt = latestPromptRef.current;
    if (currentLatestPrompt.trim() && currentLatestPrompt !== data.prompt) {
      pushUndo(currentLatestPrompt);
    }
    onChangePrompt(data.prompt);
    if (stage === "compile" && draftEditSeqRef.current === draftSeqAtStart) {
      setDraftScript("");
    }
    if (stage === "refine") {
      setRefineInput("");
    }

    if (data.truncated) {
      setLastTruncated(data.finishReason || "length");
      setAssistNotice(
        `输出达到长度上限被截断（finish_reason: ${data.finishReason || "length"}），已保留草稿，请点下方「继续补全」或在 API 设置中调大 max_tokens。`,
      );
      return;
    }

    setLastTruncated(null);
    const strippedNote =
      data.strippedTags && data.strippedTags.length > 0
        ? `（已自动清理未上传标签：${[...new Set(data.strippedTags)].join("、")}）`
        : "";
    setAssistNotice(`已生成 ${selectedPreset.defaultSeconds}s 导演提示词${strippedNote}${visionOverflowNote}`);
  }

  function handleAutofix() {
    if (liveLint.issues.length === 0) return;
    const fixText =
      "Fix ONLY these lint issues while keeping core plot, dialogue, and unaffected shots intact:\n" +
      liveLint.issues.map((issue, idx) => `${idx + 1}. ${issue.autoFixHint}`).join("\n");
    void runAssist("refine", { refineInstruction: fixText });
  }

  function handlePrimaryCompileClick() {
    if (assistLoading && assistLoading !== "test") {
      stopGeneration();
      return;
    }
    if (isCompiledDirector) {
      void runAssist("refine", {
        refineInstruction:
          "Polish cinematography into official MiniMax H3 natural-English camera grammar, ground character gaze, confirm immediate mouth closure after spoken lines, and refine overall_soundscape without repeating dialogue while keeping all existing plot beats and structure intact.",
      });
    } else {
      void runAssist("direct");
    }
  }

  function handleApplyRecipe(recipe: H3DirectorRecipe, mode: "idea" | "ready") {
    const nextText = mode === "ready" && recipe.readyPrompt ? recipe.readyPrompt : recipe.idea;
    if (prompt.trim() && prompt !== nextText) {
      pushUndo(prompt);
    }
    updateConfig({
      format: recipe.recommendedFormat,
      style: recipe.recommendedStyle,
      pov: recipe.recommendedPov,
      dialogueMode: recipe.recommendedDialogueMode,
    });
    setLastTruncated(null);
    setAssistError(null);
    onChangePrompt(nextText);
    setRecipeBoxOpen(false);
    setAssistNotice(
      mode === "ready" && recipe.readyPrompt
        ? `已直填「${recipe.title}」官方标准范例（可直接生成或继续微调）`
        : `已载入「${recipe.title}」创意并对齐推荐导演策略，点右上「AI 导演编排」即可生成完整分镜`,
    );
  }

  const filteredRecipes = useMemo(
    () =>
      recipeCategory === "all"
        ? H3_DIRECTOR_RECIPES
        : H3_DIRECTOR_RECIPES.filter((item) => item.category === recipeCategory),
    [recipeCategory],
  );

  async function handleCopyDebug() {
    if (!lastDebug) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(lastDebug, null, 2));
      setCopiedDebug(true);
      setTimeout(() => setCopiedDebug(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  const isBusy = assistLoading !== null;
  const isGenerating = assistLoading !== null && assistLoading !== "test";
  const is30s = selectedPreset.defaultSeconds >= 30;

  return (
    <div className="mb-3">
      {/* 顶部标题 + 主操作栏 */}
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
        <label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink-soft)]">
          <Clapperboard className="size-3.5 text-[var(--accent)]" />
          画面想法 / 导演提示词
        </label>
        <div className="flex flex-wrap items-center gap-1.5">
          {undoStack.length > 0 ? (
            <button
              type="button"
              disabled={isBusy}
              onClick={handleUndo}
              title="撤销到上一版提示词"
              className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-soft)] transition hover:text-[var(--accent)] disabled:opacity-45"
            >
              <RotateCcw className="size-3" />
              撤销{undoStack.length > 1 ? `(${undoStack.length})` : ""}
            </button>
          ) : null}

          {promptAssistAvailable ? (
            <>
              <button
                type="button"
                disabled={!isGenerating && (!prompt.trim() || assistLoading === "test")}
                onClick={handlePrimaryCompileClick}
                title={
                  isGenerating
                    ? "点击立即停止当前生成"
                    : isCompiledDirector
                      ? "对当前导演协议做一轮光影、运镜与声景精修"
                      : `根据主框内容自动编排 ${selectedPreset.defaultSeconds}s 完整 H3 导演提示词`
                }
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-45",
                  isGenerating
                    ? "bg-rose-600 hover:bg-rose-700"
                    : "bg-[var(--accent)] hover:opacity-90",
                )}
              >
                {isGenerating ? (
                  <>
                    <Square className="size-2.5 fill-current" />
                    停止
                  </>
                ) : (
                  <>
                    <Sparkles className="size-3" />
                    {isCompiledDirector ? "精修提示词" : "AI 导演编排"}
                  </>
                )}
              </button>

              <button
                type="button"
                aria-expanded={panelOpen}
                onClick={() => setPanelOpen((prev) => !prev)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition",
                  panelOpen
                    ? "border-[var(--accent)] bg-[#fff3e8] text-[var(--accent)]"
                    : "border-[var(--line)] bg-white/80 text-[var(--ink-soft)] hover:border-[var(--accent)] hover:text-[var(--accent)]",
                )}
              >
                <Wand2 className="size-3" />
                导演台
                {config.visionEnabled && images.length > 0 ? (
                  <span className="rounded-full bg-sky-100 px-1.5 text-[9.5px] font-semibold text-sky-800">
                    看图
                  </span>
                ) : null}
                {adultModeEnabled ? (
                  <span className="rounded-full bg-rose-100 px-1.5 text-[9.5px] font-semibold text-rose-700">
                    {config.adultMode === "artistic" ? "18+艺术" : "18+直白"}
                  </span>
                ) : null}
              </button>
            </>
          ) : null}
        </div>
      </div>

      {/* 展开式导演工作台面板 */}
      {promptAssistAvailable && panelOpen ? (
        <div className="mb-2.5 grid gap-2.5 rounded-xl border border-[#e3cdb4] bg-[#fff5e8]/95 p-3">
          {/* 1. 拍摄协议与导演策略 */}
          <div className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold text-[var(--ink)]">
                导演编排策略 · 自动对齐 {selectedPreset.defaultSeconds}s{is30s ? "（双半段）" : ""}
              </span>
              <div className="flex flex-wrap items-center gap-1">
                <div className="inline-flex rounded-full border border-[var(--line)] bg-white p-0.5 text-[10px] font-semibold">
                  {H3_PROMPT_FORMAT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      title={opt.hint}
                      aria-pressed={config.format === opt.id}
                      onClick={() => updateConfig({ format: opt.id })}
                      className={cn(
                        "rounded-full px-2 py-0.5 transition",
                        config.format === opt.id
                          ? "bg-[#5a4a3b] text-white"
                          : "text-[var(--ink-soft)] hover:text-[var(--ink)]",
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  aria-label="18+ 成人向扩写"
                  aria-pressed={adultModeEnabled}
                  onClick={toggleAdultMode}
                  className={cn(
                    "inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold transition",
                    adultModeEnabled
                      ? "border-rose-400 bg-rose-50 text-rose-700"
                      : "border-[var(--line)] bg-white text-[var(--ink-soft)] hover:border-[var(--accent)] hover:text-[var(--ink)]",
                  )}
                >
                  18+
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <label className="grid gap-1 text-[10px] font-medium text-[var(--ink-soft)]">
                还原策略
                <select
                  value={config.fidelity}
                  onChange={(e) => updateConfig({ fidelity: e.target.value as H3PromptFidelity })}
                  className="rounded-lg border border-[var(--line)] bg-white px-1.5 py-1 text-[11px] font-medium text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                >
                  {H3_PROMPT_FIDELITY_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-1 text-[10px] font-medium text-[var(--ink-soft)]">
                镜头视角
                <select
                  value={config.pov}
                  onChange={(e) => updateConfig({ pov: e.target.value as H3PromptPov })}
                  className="rounded-lg border border-[var(--line)] bg-white px-1.5 py-1 text-[11px] font-medium text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                >
                  {H3_PROMPT_POV_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-1 text-[10px] font-medium text-[var(--ink-soft)]">
                对白策略
                <select
                  value={config.dialogueMode}
                  onChange={(e) =>
                    updateConfig({ dialogueMode: e.target.value as H3PromptDialogueMode })
                  }
                  className="rounded-lg border border-[var(--line)] bg-white px-1.5 py-1 text-[11px] font-medium text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                >
                  {H3_PROMPT_DIALOGUE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* 风格标签 */}
            <div className="flex flex-wrap gap-1">
              {H3_PROMPT_STYLE_OPTIONS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={config.style === item.id}
                  onClick={() => updateConfig({ style: item.id })}
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-[10px] font-medium transition",
                    config.style === item.id
                      ? "border-[var(--accent)] bg-white text-[var(--accent)]"
                      : "border-transparent bg-white/65 text-[var(--ink-soft)] hover:bg-white",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {/* 视觉看图开关 */}
            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--line)]/80 bg-white/75 px-2.5 py-1.5 text-[11px] text-[var(--ink)]">
              <span className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={config.visionEnabled}
                  onChange={(e) => updateConfig({ visionEnabled: e.target.checked })}
                  className="size-3.5 accent-[var(--accent)]"
                />
                <Eye className="size-3.5 text-[var(--accent)]" />
                <span>让写词模型看参考图（需视觉模型，最多附前 {H3_MAX_VISION_IMAGES} 张）</span>
              </span>
              {images.length > 0 ? (
                <span className="shrink-0 font-mono text-[10px] text-[var(--ink-soft)]">
                  {Math.min(images.length, H3_MAX_VISION_IMAGES)}/{images.length} 张
                </span>
              ) : null}
            </label>

            {/* 18+ 档位展开区 */}
            {adultModeEnabled ? (
              <div className="grid gap-1.5 rounded-lg border border-rose-200 bg-rose-50/90 p-2 text-rose-800">
                <div className="flex flex-wrap items-center gap-1">
                  {H3_ADULT_MODE_OPTIONS.filter(({ id }) => id !== "off").map(({ id, label }) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={config.adultMode === id}
                      onClick={() => updateConfig({ adultMode: id })}
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[10.5px] font-semibold transition",
                        config.adultMode === id
                          ? "border-rose-700 bg-rose-700 text-white"
                          : "border-rose-200 bg-white hover:border-rose-400",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p className="text-[10.5px] leading-relaxed">
                  {config.adultMode === "artistic"
                    ? "用光影、剪影、眼神与近场呼吸刻画成年角色自愿的亲密张力（高过审，默认无冗余配乐）。"
                    : "以客观摄影指导式正面物理描写还原成年角色自愿的亲密互动、接触点与近麦声景（默认无配乐 N/A）；若写词模型不支持看图，可先在下方提取视觉档案再切纯文本模型。"}
                </p>
                <div className="flex flex-wrap gap-1">
                  {H3_ADULT_QUICK_CHIPS.map((chip) => {
                    const alreadyAdded = prompt.includes(chip.text);
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        disabled={alreadyAdded}
                        onClick={() => {
                          const base = prompt.trimEnd();
                          onChangePrompt(base ? `${base}\n${chip.text}` : chip.text);
                        }}
                        className="rounded-full border border-rose-200 bg-white px-2 py-0.5 text-[10px] transition enabled:hover:border-rose-400 disabled:opacity-45"
                      >
                        + {chip.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* 两步工作流按钮：先出中文剧本再编译 */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={isBusy || !prompt.trim()}
                onClick={() => void runAssist("script")}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-white px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-45"
              >
                {assistLoading === "script" ? (
                  <Loader2 className="size-3 animate-spin" />
                ) : (
                  <FileText className="size-3" />
                )}
                先出中文剧本核对
              </button>
              <span className="text-[10px] text-[var(--ink-soft)]">
                先在下方主框写一句话，再点编排或出剧本
              </span>
            </div>

            {/* 第一阶段中文剧本预览与编译 */}
            {draftScript ? (
              <div className="rounded-lg border border-[#dec7ac] bg-white p-2">
                <div className="mb-1 flex items-center justify-between text-[10px] font-semibold text-[var(--ink-soft)]">
                  <span>中文分镜剧本（可先修改剧情与台词，再一键编译）</span>
                  <button
                    type="button"
                    onClick={() => {
                      draftEditSeqRef.current++;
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
                    draftEditSeqRef.current++;
                    setDraftScript(e.target.value);
                  }}
                  rows={5}
                  maxLength={8000}
                  className="w-full resize-y rounded border border-[var(--line)]/70 bg-[#fffcf8] p-2 text-[11px] leading-5 text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void runAssist("compile")}
                  className="mt-1.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[11px] font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                >
                  {assistLoading === "compile" ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : (
                    <Wand2 className="size-3" />
                  )}
                  确认剧本并编译填入主框
                </button>
              </div>
            ) : null}
          </div>

          {/* 1.5 折叠卡：精选社区 & 官方 H3 导演配方库 */}
          <div className="rounded-lg border border-[#e6d5bf] bg-white/85 px-2.5 py-1.5">
            <button
              type="button"
              aria-expanded={recipeBoxOpen}
              onClick={() => setRecipeBoxOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-2 py-0.5 text-left text-[11px] font-semibold text-[var(--ink)] hover:text-[var(--accent)]"
            >
              <span className="inline-flex items-center gap-1.5">
                <Library className="size-3.5 text-[var(--accent)]" />
                精选社区 & 官方 H3 配方库
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--ink-soft)]">
                {H3_DIRECTOR_RECIPES.length} 套模板
                {recipeBoxOpen ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
              </span>
            </button>
            {recipeBoxOpen ? (
              <div className="mt-2 grid gap-2 border-t border-[var(--line)]/60 pt-2">
                <div className="flex flex-wrap gap-1">
                  {H3_DIRECTOR_RECIPE_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      aria-pressed={recipeCategory === cat.id}
                      onClick={() => setRecipeCategory(cat.id)}
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[10px] font-medium transition",
                        recipeCategory === cat.id
                          ? "border-[var(--accent)] bg-[#fff3e8] text-[var(--accent)]"
                          : "border-[var(--line)]/70 bg-white text-[var(--ink-soft)] hover:border-[var(--accent)]/60",
                      )}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
                <div className="grid max-h-56 gap-1.5 overflow-y-auto pr-0.5">
                  {filteredRecipes.map((recipe) => (
                    <div
                      key={recipe.id}
                      className="grid gap-1 rounded-lg border border-[var(--line)]/75 bg-[#fffcf8] p-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="text-[11px] font-semibold text-[var(--ink)]">
                          {recipe.title}
                        </span>
                        <span className="rounded-full bg-[#f4e7d8] px-1.5 py-0.5 text-[9.5px] font-semibold text-[#7a4b24]">
                          {recipe.badge}
                        </span>
                      </div>
                      <p className="line-clamp-2 text-[10px] leading-relaxed text-[var(--ink-soft)]">
                        {recipe.idea}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                        <span className="text-[9.5px] text-[var(--ink-soft)]/80">
                          {recipe.needsRefs ? `${recipe.sourceNote} · ${recipe.needsRefs}` : recipe.sourceNote}
                        </span>
                        <div className="flex items-center gap-1">
                          {recipe.readyPrompt ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleApplyRecipe(recipe, "ready")}
                              className="rounded-md border border-[#d9b692] bg-[#fff0e0] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)] transition hover:bg-[#ffe4c7] disabled:opacity-45"
                            >
                              直填官方范例
                            </button>
                          ) : null}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleApplyRecipe(recipe, "idea")}
                            className="rounded-md bg-[#5a4a3b] px-2 py-0.5 text-[10px] font-semibold text-white transition hover:bg-[var(--accent)] disabled:opacity-45"
                          >
                            套用创意
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          {/* 2. 折叠卡：角色视觉档案（Subject Bible）与固定导演指令 */}
          <div className="rounded-lg border border-[#e6d5bf] bg-white/85 px-2.5 py-1.5">
            <button
              type="button"
              aria-expanded={bibleBoxOpen}
              onClick={() => setBibleBoxOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-2 py-0.5 text-left text-[11px] font-semibold text-[var(--ink)] hover:text-[var(--accent)]"
            >
              <span className="inline-flex items-center gap-1.5">
                <BookOpen className="size-3.5 text-[var(--accent)]" />
                角色视觉档案（Subject Bible）& 固定偏好
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--ink-soft)]">
                {config.subjectBible.trim() || config.extraDirectorNote.trim() ? "已启用" : "选填"}
                {bibleBoxOpen ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
              </span>
            </button>
            {bibleBoxOpen ? (
              <div className="mt-2 grid gap-2 border-t border-[var(--line)]/60 pt-2">
                <label className="grid gap-1">
                  <span className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-medium text-[var(--ink-soft)]">
                    <span>角色视觉档案（跨视频锁脸、锁身材、锁服装与声线）</span>
                    <span className="inline-flex items-center gap-2">
                      {images.length > 0 ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void runAssist("analyze_vision")}
                          title="一次性用视觉模型读取当前参考图并写入档案，之后可关掉看图换纯文本模型改词"
                          className="inline-flex items-center gap-1 rounded-full border border-[#dec4a8] bg-[#fff4e6] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)] transition hover:bg-[#ffe8cf] disabled:opacity-45"
                        >
                          {assistLoading === "analyze_vision" ? (
                            <Loader2 className="size-2.5 animate-spin" />
                          ) : (
                            <ScanEye className="size-2.5" />
                          )}
                          从参考图提取档案
                        </button>
                      ) : null}
                      <span className="font-mono">
                        {config.subjectBible.length}/{H3_MAX_SUBJECT_BIBLE_CHARS}
                      </span>
                    </span>
                  </span>
                  <textarea
                    rows={3}
                    maxLength={H3_MAX_SUBJECT_BIBLE_CHARS}
                    value={config.subjectBible}
                    onChange={(e) => updateConfig({ subjectBible: e.target.value })}
                    placeholder="例如：女主 24 岁，黑长微卷发、右眼下方小泪痣、168cm 纤细身形，常穿炭黑色羊绒大衣配银色细项链，低沉微哑女中音。"
                    className="w-full resize-y rounded-md border border-[var(--line)] bg-white px-2 py-1.5 text-[11px] leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                </label>
                <label className="grid gap-1">
                  <span className="flex items-center justify-between text-[10px] font-medium text-[var(--ink-soft)]">
                    <span>固定追加导演指令（每次自动附加到协议末尾）</span>
                    <span className="font-mono">
                      {config.extraDirectorNote.length}/{H3_MAX_EXTRA_DIRECTOR_NOTE_CHARS}
                    </span>
                  </span>
                  <textarea
                    rows={2}
                    maxLength={H3_MAX_EXTRA_DIRECTOR_NOTE_CHARS}
                    value={config.extraDirectorNote}
                    onChange={(e) => updateConfig({ extraDirectorNote: e.target.value })}
                    placeholder="例如：偏爱王家卫式霓虹雨夜冷暖反差、镜头克制少用大晃动、不要出现画外旁白。"
                    className="w-full resize-y rounded-md border border-[var(--line)] bg-white px-2 py-1.5 text-[11px] leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                </label>
              </div>
            ) : null}
          </div>

          {/* 3. 折叠卡：我的写词 API（BYOK）与推理模型设置 */}
          <div className="rounded-lg border border-[#e6d5bf] bg-white/85 px-2.5 py-1.5">
            <button
              type="button"
              aria-expanded={apiBoxOpen}
              onClick={() => setApiBoxOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-2 py-0.5 text-left text-[11px] font-semibold text-[var(--ink)] hover:text-[var(--accent)]"
            >
              <span className="inline-flex items-center gap-1.5">
                <KeyRound className="size-3.5 text-[var(--accent)]" />
                我的写词 API（仅存本地浏览器）
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[9.5px] font-semibold",
                    userApiReady
                      ? "bg-emerald-50 text-emerald-700"
                      : hasSitePromptAssist
                        ? "bg-amber-50 text-amber-800"
                        : "bg-stone-100 text-stone-600",
                  )}
                >
                  {userApiReady ? config.model.trim() : hasSitePromptAssist ? "站点公共通道" : "待配置"}
                </span>
                {apiBoxOpen ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
              </span>
            </button>

            {apiBoxOpen ? (
              <div className="mt-2 grid gap-2 border-t border-[var(--line)]/60 pt-2">
                <input
                  type="url"
                  value={config.baseUrl}
                  onChange={(e) => updateConfig({ baseUrl: e.target.value })}
                  placeholder="HTTPS Base URL，如 https://api.deepseek.com/v1"
                  className="w-full rounded-md border border-[var(--line)] bg-white px-2 py-1 font-mono text-[11px] text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="text"
                    value={config.model}
                    onChange={(e) => updateConfig({ model: e.target.value })}
                    placeholder="模型名，如 deepseek-chat"
                    className="w-full rounded-md border border-[var(--line)] bg-white px-2 py-1 font-mono text-[11px] text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                  <input
                    type="password"
                    value={config.apiKey}
                    onChange={(e) => updateConfig({ apiKey: e.target.value })}
                    placeholder="API Key (sk-...)"
                    className="w-full rounded-md border border-[var(--line)] bg-white px-2 py-1 font-mono text-[11px] text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="grid grid-cols-2 items-center gap-2">
                  <label className="flex cursor-pointer items-center gap-1.5 text-[10.5px] text-[var(--ink)]">
                    <input
                      type="checkbox"
                      checked={config.omitTemperature}
                      onChange={(e) => updateConfig({ omitTemperature: e.target.checked })}
                      className="size-3.5 accent-[var(--accent)]"
                    />
                    <span>不传 temperature（推理模型）</span>
                  </label>
                  <input
                    type="number"
                    min={512}
                    max={32768}
                    value={config.maxTokens}
                    onChange={(e) => updateConfig({ maxTokens: e.target.value })}
                    placeholder="max_tokens（默认 4096/8192）"
                    className="w-full rounded-md border border-[var(--line)] bg-white px-2 py-1 font-mono text-[10.5px] text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                  <span className="text-[var(--ink-soft)]">
                    密钥仅存于本机浏览器 localStorage，后台不收录。
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy || !userApiReady}
                      onClick={() => void handleTestUserApi()}
                      className="font-semibold text-[var(--accent)] hover:underline disabled:opacity-45"
                    >
                      {assistLoading === "test" ? "测试中…" : "测试连接"}
                    </button>
                    {hasAnySavedConfig ? (
                      <button
                        type="button"
                        onClick={clearAllConfig}
                        className="text-[var(--ink-soft)] hover:text-rose-600"
                      >
                        清空本地配置
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* 自定义 System Prompt 折叠项 */}
                <div className="border-t border-[var(--line)]/60 pt-1.5">
                  <button
                    type="button"
                    aria-expanded={customSystemOpen}
                    onClick={() => setCustomSystemOpen((v) => !v)}
                    className="flex w-full items-center justify-between text-left text-[10.5px] font-semibold text-[var(--ink)] hover:text-[var(--accent)]"
                  >
                    <span className="inline-flex items-center gap-1">
                      {customSystemOpen ? (
                        <ChevronUp className="size-3" />
                      ) : (
                        <ChevronDown className="size-3" />
                      )}
                      自定义 System Prompt（选填）
                    </span>
                    <span
                      className={cn(
                        "rounded-full px-1.5 py-0.5 text-[9.5px]",
                        hasCustomSystemPrompt
                          ? "bg-amber-100 text-amber-800"
                          : "bg-stone-100 text-[var(--ink-soft)]",
                      )}
                    >
                      {hasCustomSystemPrompt ? "已自定义" : "默认模板"}
                    </span>
                  </button>
                  {customSystemOpen ? (
                    <div className="mt-1.5 grid gap-1.5">
                      <textarea
                        aria-label="自定义 System Prompt（选填）"
                        rows={4}
                        maxLength={H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS}
                        value={config.systemPrompt}
                        onChange={(e) => updateConfig({ systemPrompt: e.target.value })}
                        placeholder="留空使用内置 MiniMax H3 电影导演协议；填写后覆盖基础导演段（仍自动保留六区块与素材标签对齐）。"
                        className="w-full resize-y rounded-md border border-[var(--line)] bg-white px-2 py-1.5 text-[11px] leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                      />
                      <div className="flex items-center justify-between text-[10px] text-[var(--ink-soft)]">
                        <span className="tabular-nums">
                          {config.systemPrompt.length}/{H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              updateConfig({ systemPrompt: H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT })
                            }
                            className="font-semibold text-[var(--accent)] hover:underline"
                          >
                            载入默认模板
                          </button>
                          {config.systemPrompt ? (
                            <button
                              type="button"
                              onClick={() => updateConfig({ systemPrompt: "" })}
                              className="font-semibold text-[var(--ink-soft)] hover:text-rose-600"
                            >
                              恢复默认
                            </button>
                          ) : null}
                        </div>
                      </div>
                      {hasCustomSystemPrompt && adultModeEnabled ? (
                        <label className="flex items-start gap-1.5 text-[10.5px] leading-relaxed text-[var(--ink)]">
                          <input
                            type="checkbox"
                            checked={config.skipBuiltInAdultInstructions}
                            onChange={(e) =>
                              updateConfig({ skipBuiltInAdultInstructions: e.target.checked })
                            }
                            className="mt-0.5 size-3.5 shrink-0 accent-rose-600"
                          />
                          <span>跳过内置 18+ 附加段，完全由自定义 System Prompt 控制风格</span>
                        </label>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>

          {/* 4. 折叠卡：最近一次请求脱敏调试 */}
          {lastDebug ? (
            <div className="rounded-lg border border-[#e6d5bf] bg-white/85 px-2.5 py-1.5">
              <button
                type="button"
                aria-expanded={debugOpen}
                onClick={() => setDebugOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-2 py-0.5 text-left text-[11px] font-semibold text-[var(--ink-soft)] hover:text-[var(--ink)]"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Bug className="size-3.5" />
                  最近一次请求调试（已脱敏）
                </span>
                <span className="font-mono text-[10px]">
                  {lastDebug.model} · {(lastDebug.latencyMs / 1000).toFixed(1)}s · {lastDebug.finishReason}
                </span>
              </button>
              {debugOpen ? (
                <div className="mt-2 grid gap-1.5 border-t border-[var(--line)]/60 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-[var(--ink-soft)]">
                    <span className="font-mono">
                      host={lastDebug.endpointHost || "site"} · temp=
                      {lastDebug.temperature === null ? "omitted" : lastDebug.temperature} · max=
                      {lastDebug.maxTokens} · vision={lastDebug.visionCount}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyDebug()}
                      className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] hover:underline"
                    >
                      <Copy className="size-3" />
                      {copiedDebug ? "已复制" : "复制 JSON"}
                    </button>
                  </div>
                  <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-words rounded-md border border-[var(--line)] bg-[#faf6ef] p-2 font-mono text-[10px] leading-relaxed text-[var(--ink)]">
                    {`[SYSTEM]\n${lastDebug.systemPreview}\n\n[USER]\n${lastDebug.userPreview}`}
                  </pre>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* 流式实时进度条 + 实时片段预览 */}
      {streamState ? (
        <div className="mb-2 rounded-xl border border-[#e3c4a4] bg-[#fff4e6] px-3 py-2 text-[11px] text-[#6d4526]">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Loader2 className="size-3.5 animate-spin text-[var(--accent)]" />
              {streamState.phase === "connecting"
                ? "正在连接写词模型…"
                : streamState.phase === "thinking"
                  ? `模型深度思考中（已思考 ${streamState.thinkingChars.toLocaleString()} 字）…`
                  : `正在实时编排分镜（已输出 ${streamState.chars.toLocaleString()} 字）…`}
            </span>
            <button
              type="button"
              onClick={stopGeneration}
              className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700 hover:bg-rose-200"
            >
              停止
            </button>
          </div>
          {streamState.preview ? (
            <p className="mt-1.5 line-clamp-3 whitespace-pre-wrap break-words rounded-md bg-white/75 px-2 py-1 font-mono text-[10px] leading-4 text-[var(--ink-soft)]">
              {streamState.preview}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* 提示与报错 */}
      {assistError ? (
        <p role="alert" className="mb-1.5 rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-700">
          {assistError}
        </p>
      ) : null}
      {assistNotice && !assistError ? (
        <p role="status" className="mb-1.5 rounded-lg bg-emerald-50/90 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800">
          {assistNotice}
        </p>
      ) : null}

      {/* 单一主输入框 */}
      <textarea
        ref={textareaRef}
        value={prompt}
        maxLength={H3_MAX_PROMPT_CHARS}
        onChange={(e) => {
          onChangePrompt(e.target.value);
          if (lastTruncated) setLastTruncated(null);
        }}
        placeholder={`直接写一句画面想法后点「AI 导演编排」，或粘贴完整 H3 提示词；30s 自动拆双半段 ---------，带参考图可点图下标插入 @图片1…`}
        rows={6}
        className="min-h-[132px] w-full resize-y rounded-xl border border-[var(--line)] bg-white/90 px-3 py-2.5 text-sm leading-6 text-[var(--ink)] outline-none placeholder:text-[#8d7d6f]/70 focus:border-[var(--accent)]"
      />

      {/* 字数计数 + 实时体检条 */}
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
        {showDirectorFeedback ? (
          <div className="flex flex-wrap items-center gap-1">
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold",
                liveLint.status === "error"
                  ? "bg-rose-100 text-rose-800"
                  : liveLint.status === "warn"
                    ? "bg-amber-100 text-amber-800"
                    : "bg-emerald-100 text-emerald-800",
              )}
            >
              {liveLint.status === "error" ? (
                <AlertCircle className="size-3" />
              ) : liveLint.status === "warn" ? (
                <AlertTriangle className="size-3" />
              ) : (
                <CheckCircle2 className="size-3" />
              )}
              {liveLint.chars.toLocaleString()} / {liveLint.hardMax.toLocaleString()} 字
              {liveLint.shotCount > 0 ? ` · ${liveLint.shotCount} 镜` : ""}
              {liveLint.status === "ok" ? " ✓" : ""}
            </span>
            {lastTruncated ? (
              <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-800">
                已截断 ({lastTruncated})
              </span>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--ink-soft)]/80">
            <span>建议：先写简短创意，点右上「AI 导演编排」自动生成完整分镜</span>
            {promptAssistAvailable ? (
              <button
                type="button"
                onClick={() => {
                  setPanelOpen(true);
                  setRecipeBoxOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-full border border-[#e3c8ab] bg-[#fff6eb] px-2 py-0.5 font-semibold text-[var(--accent)] transition hover:bg-[#ffebd6]"
              >
                <Library className="size-2.5" />
                套用精选配方
              </button>
            ) : null}
          </div>
        )}
        <span className="font-mono text-[10px] text-[var(--ink-soft)]/75">
          {prompt.length.toLocaleString()} / {H3_MAX_PROMPT_CHARS.toLocaleString()}
        </span>
      </div>

      {/* 体检具体问题列表 */}
      {showDirectorFeedback && liveLint.issues.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {liveLint.issues.map((issue) => (
            <span
              key={issue.id}
              className={cn(
                "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-medium",
                issue.severity === "error"
                  ? "bg-rose-50 text-rose-700 ring-1 ring-rose-200"
                  : "bg-amber-50 text-amber-800 ring-1 ring-amber-200",
              )}
            >
              {issue.severity === "error" ? "错误：" : "提示："}
              {issue.message}
            </span>
          ))}
        </div>
      ) : null}

      {/* 局部微调与截断续写工具条 */}
      {promptAssistAvailable && showDirectorFeedback ? (
        <div className="mt-2 grid gap-1.5 rounded-xl border border-[var(--line)]/85 bg-white/75 p-2">
          <div className="flex flex-wrap items-center gap-1">
            {lastTruncated ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void runAssist("continue")}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2 py-1 text-[10.5px] font-semibold text-white transition hover:opacity-90 disabled:opacity-45"
              >
                <Sparkles className="size-3" />
                继续补全
              </button>
            ) : null}
            {liveLint.issues.length > 0 ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={handleAutofix}
                className="inline-flex items-center gap-1 rounded-lg bg-[#fff0e0] px-2 py-1 text-[10.5px] font-semibold text-[var(--accent)] ring-1 ring-[#e8c6a6] transition hover:bg-[#ffe5cc] disabled:opacity-45"
              >
                <Wrench className="size-3" />
                按体检项自动修复
              </button>
            ) : null}
            <button
              type="button"
              disabled={isBusy}
              onClick={() =>
                void runAssist("refine", {
                  refineInstruction:
                    "Tighten repetitive wording to fit comfortably within the recommended character budget while keeping every visual anchor, shot beat, dialogue line, and sound layer intact.",
                })
              }
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-white px-2 py-1 text-[10.5px] font-medium text-[var(--ink-soft)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-45"
            >
              <Scissors className="size-3" />
              压缩字数
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() =>
                void runAssist("refine", {
                  refineInstruction:
                    "Polish ONLY the spoken dialogue inside <d>...</d> so it sounds natural, concise (<= 18 Chinese chars per line), uses basic punctuation only, and closes the speaker's lips right afterward without changing speakers or meaning.",
                })
              }
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-white px-2 py-1 text-[10.5px] font-medium text-[var(--ink-soft)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-45"
            >
              润色台词
            </button>
            {H3_QUICK_REFINE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                disabled={isBusy}
                onClick={() => void runAssist("refine", { refineInstruction: preset.instruction })}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-white px-2 py-1 text-[10.5px] font-medium text-[var(--ink-soft)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-45"
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={refineInput}
              disabled={isBusy}
              onChange={(e) => setRefineInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && refineInput.trim()) {
                  e.preventDefault();
                  void runAssist("refine", { refineInstruction: refineInput });
                }
              }}
              placeholder="局部改镜指令，如：把 Shot 2 改近景特写、雨下大一点"
              className="min-w-0 flex-1 rounded-lg border border-[var(--line)] bg-white px-2 py-1 text-[11px] text-[var(--ink)] outline-none focus:border-[var(--accent)] disabled:opacity-50"
            />
            <button
              type="button"
              disabled={isBusy || !refineInput.trim()}
              onClick={() => void runAssist("refine", { refineInstruction: refineInput })}
              className="shrink-0 rounded-lg bg-[#5a4a3b] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[var(--accent)] disabled:opacity-45"
            >
              微调
            </button>
          </div>
        </div>
      ) : null}

      {/* 折叠式镜头时间轴预览 */}
      {parsedTimeline &&
      (parsedTimeline.subjects.length > 0 || parsedTimeline.subParts.length > 0) ? (
        <div className="mt-2 rounded-xl border border-[var(--line)]/80 bg-white/70">
          <button
            type="button"
            aria-expanded={timelineOpen}
            onClick={() => setTimelineOpen((v) => !v)}
            className="flex w-full items-center justify-between px-3 py-1.5 text-[11px] font-semibold text-[var(--ink-soft)] hover:text-[var(--ink)]"
          >
            <span>
              镜头时间轴预览（{parsedTimeline.subParts.length} 段 · {liveLint.shotCount} 镜
              {parsedTimeline.subjects.length > 0
                ? ` · ${parsedTimeline.subjects.length} 主体`
                : ""}
              ）
            </span>
            {timelineOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </button>
          {timelineOpen ? (
            <div className="grid gap-2 border-t border-[var(--line)]/60 p-2.5 text-[11px] leading-relaxed">
              {parsedTimeline.subjects.length > 0 ? (
                <div className="grid gap-1 rounded-lg bg-[#faf5ee] p-2">
                  <span className="text-[10px] font-semibold text-[var(--ink-soft)]">主体锚点</span>
                  {parsedTimeline.subjects.map((sub) => (
                    <p key={sub.number} className="text-[10.5px] text-[var(--ink)]">
                      <span className="font-mono font-semibold text-[var(--accent)]">
                        &lt;Subject {sub.number}&gt;
                      </span>{" "}
                      {sub.description.slice(0, 140)}
                      {sub.description.length > 140 ? "…" : ""}
                    </p>
                  ))}
                </div>
              ) : null}

              {parsedTimeline.subParts.map((part) => (
                <div key={part.index} className="grid gap-1.5 rounded-lg border border-[var(--line)]/70 bg-white p-2">
                  {parsedTimeline.subParts.length > 1 ? (
                    <div className="flex items-center justify-between text-[10px] font-semibold text-[var(--accent)]">
                      <span>SUB-PART {part.index + 1}</span>
                      <span className="font-mono text-[var(--ink-soft)]">
                        {part.index === 0 ? "0-15s" : "15-30s"}
                      </span>
                    </div>
                  ) : null}
                  {part.shots.map((shot) => (
                    <div key={`${part.index}-${shot.number}`} className="grid gap-0.5 border-l-2 border-[#e3cdb4] pl-2">
                      <div className="flex items-baseline gap-1.5">
                        <span className="shrink-0 font-mono text-[10px] font-semibold text-[var(--ink)]">
                          Shot {shot.number}
                        </span>
                        {shot.time ? (
                          <span className="shrink-0 font-mono text-[10px] text-[var(--accent)]">
                            {shot.time}
                          </span>
                        ) : null}
                        <span className="truncate text-[10.5px] text-[var(--ink-soft)]">
                          {shot.summary}
                        </span>
                      </div>
                      {shot.dialogues.map((dlg, dIdx) => (
                        <div
                          key={dIdx}
                          className="flex flex-wrap items-center gap-1 text-[10.5px] text-[var(--ink)]"
                        >
                          {dlg.speaker ? (
                            <span className="rounded bg-[#f3e8da] px-1 font-mono text-[9.5px] font-semibold">
                              {dlg.speaker}
                            </span>
                          ) : null}
                          <span>「{dlg.text}」</span>
                          {dlg.hanCount > 0 ? (
                            <span
                              className={cn(
                                "font-mono text-[9.5px]",
                                dlg.hanCount > 18
                                  ? "font-semibold text-amber-700"
                                  : "text-[var(--ink-soft)]",
                              )}
                            >
                              {dlg.hanCount}字
                            </span>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ))}
                  {part.soundscape ? (
                    <p className="text-[10px] text-[var(--ink-soft)]">
                      <strong className="text-[var(--ink)]">声景：</strong>
                      {part.soundscape}
                    </p>
                  ) : null}
                  {part.music ? (
                    <p className="text-[10px] text-[var(--ink-soft)]">
                      <strong className="text-[var(--ink)]">配乐：</strong>
                      {part.music}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
