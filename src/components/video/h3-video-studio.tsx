"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  TurnstileWidget,
  type TurnstileWidgetHandle,
} from "@/components/auth/turnstile-widget";
import type { StudioTurnstile } from "@/components/create/types";
import {
  formatPromptAssetTag,
  getPresetByName,
  H3_DEFAULT_PRESETS,
  H3_UPLOAD_MAX_BYTES,
  type H3PresetInfo,
  type H3UploadKind,
  type H3VideoJobDTO,
  type VideoQuotaSummary,
} from "@/lib/h3-video/catalog";

import { H3Composer, type UploadedAssetItem } from "./parts/h3-composer";
import { H3HistoryRail } from "./parts/h3-history-rail";
import { H3Stage } from "./parts/h3-stage";

type H3VideoStudioProps = {
  initialJobs: H3VideoJobDTO[];
  initialQuota: VideoQuotaSummary;
  presets: H3PresetInfo[];
  r2Configured: boolean;
  configured: boolean;
  promptAssistAvailable?: boolean;
  hasSitePromptAssist?: boolean;
  turnstile?: StudioTurnstile | null;
};

const ACTIVE_JOB_STATUSES = new Set(["submitting", "pending", "running", "persisting"]);

export function H3VideoStudio({
  initialJobs,
  initialQuota,
  presets: initialPresets,
  r2Configured,
  configured,
  promptAssistAvailable = true,
  hasSitePromptAssist = false,
  turnstile = null,
}: H3VideoStudioProps) {
  const presets = initialPresets.length > 0 ? initialPresets : H3_DEFAULT_PRESETS;
  const defaultPreset =
    presets.find((item) => item.name === "standard" && item.available) ??
    presets.find((item) => item.available) ??
    presets[0];

  const [modeName, setModeName] = useState(defaultPreset.name);
  const selectedPreset = useMemo<H3PresetInfo>(
    () => getPresetByName(presets, modeName) ?? defaultPreset,
    [presets, modeName, defaultPreset],
  );

  const [prompt, setPrompt] = useState("");
  const [seconds, setSeconds] = useState<number>(defaultPreset.defaultSeconds || 8);
  const [width, setWidth] = useState<number>(defaultPreset.width ?? defaultPreset.canvasWidth ?? 1344);
  const [height, setHeight] = useState<number>(defaultPreset.height ?? defaultPreset.canvasHeight ?? 768);
  const [upscaleHeight, setUpscaleHeight] = useState<number>(720);
  const [samplerSteps, setSamplerSteps] = useState<8 | 20>(20);
  const [interpolate, setInterpolate] = useState<boolean>(true);

  const [images, setImages] = useState<UploadedAssetItem[]>([]);
  const [refVideos, setRefVideos] = useState<UploadedAssetItem[]>([]);
  const [refAudios, setRefAudios] = useState<UploadedAssetItem[]>([]);
  const [sourceVideo, setSourceVideo] = useState<UploadedAssetItem | null>(null);
  const [uploadingKind, setUploadingKind] = useState<H3UploadKind | "sourceVideo" | null>(null);

  const [jobs, setJobs] = useState<H3VideoJobDTO[]>(initialJobs);
  const [quota, setQuota] = useState<VideoQuotaSummary>(initialQuota);
  const [selectedId, setSelectedId] = useState<string | null>(initialJobs[0]?.id ?? null);
  const [submitting, setSubmitting] = useState(false);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const turnstileWidgetRef = useRef<TurnstileWidgetHandle>(null);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const isMountedRef = useRef(false);
  const needsTurnstile = Boolean(
    turnstile?.isEnabled && turnstile?.siteKey && turnstile?.protectGenerate,
  );

  const selectedJob = useMemo(
    () => jobs.find((item) => item.id === selectedId) ?? jobs[0] ?? null,
    [jobs, selectedId],
  );

  useEffect(() => {
    isMountedRef.current = true;
    const objectUrls = objectUrlsRef.current;
    return () => {
      isMountedRef.current = false;
      objectUrls.forEach((url) => URL.revokeObjectURL(url));
      objectUrls.clear();
    };
  }, []);

  function revokePreviewUrl(url?: string) {
    if (!url) return;
    URL.revokeObjectURL(url);
    objectUrlsRef.current.delete(url);
  }

  // 切换出片方式时自动把时长、画幅校准到当前档位合法范围
  function handleSelectMode(nextName: string) {
    const next = getPresetByName(presets, nextName);
    if (!next) return;
    setModeName(next.name);

    if (next.durations.length > 0) {
      setSeconds((prev) =>
        next.durations.includes(prev) ? prev : next.defaultSeconds || next.durations[0],
      );
    }
    if (next.family === "recipe") {
      if (next.width) setWidth(next.width);
      if (next.height) setHeight(next.height);
    } else if (next.family === "template" || next.family === "direct") {
      setWidth(next.canvasWidth ?? 1344);
      setHeight(next.canvasHeight ?? 768);
    }
    if (next.family === "upscale") {
      setUpscaleHeight(next.heights?.includes(720) ? 720 : (next.heights?.[0] ?? 720));
    }
    // 按新档位上限自动裁剪已有素材列表（避免误触发超限拒单）
    const removedAssets = [
      ...images.slice(next.maxImages),
      ...refVideos.slice(next.maxRefVideos),
      ...refAudios.slice(next.maxRefAudios),
    ];
    removedAssets.forEach((item) => revokePreviewUrl(item.previewUrl));
    setImages(images.slice(0, next.maxImages));
    setRefVideos(refVideos.slice(0, next.maxRefVideos));
    setRefAudios(refAudios.slice(0, next.maxRefAudios));
    setError(
      removedAssets.length > 0 ? `已切换至「${next.label}」，超出数量上限的素材已自动移除` : null,
    );
  }

  // 轮询所有进行中或待转存 R2 的任务
  const pollingIds = useMemo(
    () =>
      jobs
        .filter(
          (item) =>
            ACTIVE_JOB_STATUSES.has(item.status) ||
            (item.status === "done" && item.storageBackend === "upstream" && r2Configured && !item.persistError),
        )
        .map((item) => item.id),
    [jobs, r2Configured],
  );
  const pollingIdsRef = useRef(pollingIds);
  const pollingKey = pollingIds.join(",");
  const inFlight = useRef<Promise<void> | null>(null);

  useEffect(() => {
    pollingIdsRef.current = pollingIds;
  }, [pollingIds]);

  const syncSingleJob = useCallback(async (jobId: string, options?: { force?: boolean }) => {
    try {
      const query = options?.force ? "?force=1" : "";
      const response = await fetch(`/api/video/jobs/${jobId}${query}`, { cache: "no-store" });
      if (!response.ok) return;
      const result = (await response.json()) as {
        data?: { job: H3VideoJobDTO; quota: VideoQuotaSummary };
      };
      if (!result.data) return;
      const { job: updated, quota: nextQuota } = result.data;
      setJobs((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setQuota(nextQuota);
    } catch {
      // Ignore transient network errors during background poll
    }
  }, []);

  useEffect(() => {
    if (!pollingKey) return;
    let cancelled = false;
    let completedTicks = 0;
    let timer: number | undefined;

    function scheduleNextTick() {
      if (cancelled || document.hidden || timer !== undefined) return;
      if (inFlight.current) {
        void inFlight.current.then(scheduleNextTick);
        return;
      }
      const delay = completedTicks < 6 ? 4500 : completedTicks < 20 ? 6000 : 8000;
      timer = window.setTimeout(() => {
        timer = undefined;
        void tick();
      }, delay);
    }

    async function tick() {
      if (cancelled || document.hidden || inFlight.current) return;
      const pending = (async () => {
        for (const id of pollingIdsRef.current.slice(0, 3)) {
          if (cancelled || document.hidden) break;
          await syncSingleJob(id);
        }
      })();
      inFlight.current = pending;
      try {
        await pending;
      } finally {
        inFlight.current = null;
        completedTicks += 1;
        scheduleNextTick();
      }
    }

    function handleVisibilityChange() {
      window.clearTimeout(timer);
      timer = undefined;
      if (document.hidden) return;
      if (inFlight.current) {
        scheduleNextTick();
      } else {
        void tick();
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    scheduleNextTick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [pollingKey, syncSingleJob]);

  async function uploadFile(
    file: File,
    kind: H3UploadKind,
  ): Promise<UploadedAssetItem> {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("kind", kind);

    const response = await fetch("/api/video/uploads", {
      method: "POST",
      body: formData,
    });
    const result = (await response.json().catch(() => ({}))) as {
      data?: { ref: string; name: string; size: number; seconds: number | null };
      error?: string;
    };
    if (!response.ok || !result.data) {
      throw new Error(result.error || "素材上传失败");
    }

    return {
      ref: result.data.ref,
      name: result.data.name,
      size: result.data.size,
      seconds: result.data.seconds,
    };
  }

  async function handleUploadFiles(
    fileList: FileList | null,
    target: H3UploadKind | "sourceVideo",
  ) {
    if (!fileList || fileList.length === 0) return;
    setError(null);

    const currentCount =
      target === "image"
        ? images.length
        : target === "video"
          ? refVideos.length
          : refAudios.length;
    const maxAllowed =
      target === "image"
        ? selectedPreset.maxImages
        : target === "video"
          ? selectedPreset.maxRefVideos
          : selectedPreset.maxRefAudios;
    const remainingSlots = target === "sourceVideo" ? 1 : maxAllowed - currentCount;
    if (remainingSlots <= 0) {
      setError(`当前档位最多支持 ${maxAllowed} 个该类素材`);
      return;
    }

    const candidates = Array.from(fileList).slice(0, remainingSlots);
    const uploadKind = target === "sourceVideo" ? "video" : target;
    const maxBytes = H3_UPLOAD_MAX_BYTES[uploadKind];
    if (candidates.some((file) => file.size > maxBytes)) {
      const label = uploadKind === "image" ? "图片" : uploadKind === "video" ? "视频" : "音频";
      setError(`单个${label}不能超过 ${Math.round(maxBytes / (1024 * 1024))} MB`);
      return;
    }

    setUploadingKind(target);
    try {
      const uploadedItems: UploadedAssetItem[] = [];
      for (const file of candidates) {
        const item = await uploadFile(file, uploadKind);
        if (!isMountedRef.current) return;
        uploadedItems.push(item);
      }
      if (target === "image") {
        uploadedItems.forEach((item, index) => {
          const previewUrl = URL.createObjectURL(candidates[index]);
          objectUrlsRef.current.add(previewUrl);
          item.previewUrl = previewUrl;
          item.file = candidates[index];
          item.role = "character";
        });
        setImages((prev) => [...prev, ...uploadedItems]);
      } else if (target === "video") {
        setRefVideos((prev) => [...prev, ...uploadedItems]);
      } else if (target === "sourceVideo") {
        setSourceVideo(uploadedItems[0]);
      } else {
        setRefAudios((prev) => [...prev, ...uploadedItems]);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : target === "sourceVideo" ? "视频上传失败" : "素材上传失败",
      );
    } finally {
      setUploadingKind(null);
    }
  }

  function handleInsertAssetTag(kind: "image" | "video" | "audio", index: number) {
    const tag = formatPromptAssetTag(selectedPreset, kind, index + 1);
    const textarea = promptRef.current;
    if (!textarea) {
      setPrompt((prev) => (prev ? `${prev} ${tag}` : tag));
      return;
    }
    const start = textarea.selectionStart ?? prompt.length;
    const end = textarea.selectionEnd ?? prompt.length;
    const next = `${prompt.slice(0, start)}${tag}${prompt.slice(end)}`;
    setPrompt(next);
    requestAnimationFrame(() => {
      textarea.focus();
      const pos = start + tag.length;
      textarea.setSelectionRange(pos, pos);
    });
  }

  const canSubmit = useMemo(() => {
    if (!configured || submitting || uploadingKind !== null) return false;
    if (needsTurnstile && !turnstileToken) return false;
    if (quota.totalRemaining < 1 || quota.activeCount >= quota.maxActive) return false;

    if (selectedPreset.family === "upscale") {
      return Boolean(sourceVideo);
    }
    if (selectedPreset.family === "motion") {
      return Boolean(sourceVideo) && images.length >= 1;
    }
    if (selectedPreset.name === "tail_frame" && images.length < 1) {
      return false;
    }
    return prompt.trim().length >= 2;
  }, [
    configured,
    submitting,
    uploadingKind,
    needsTurnstile,
    turnstileToken,
    quota.totalRemaining,
    quota.activeCount,
    quota.maxActive,
    selectedPreset,
    sourceVideo,
    images.length,
    prompt,
  ]);

  async function handleSubmit() {
    setError(null);
    if (!configured) {
      setError("管理员尚未配置 H3 卡密");
      return;
    }
    if (needsTurnstile && !turnstileToken) {
      setError("请先完成人机验证后再提交");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/video/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modeName: selectedPreset.name,
          prompt: selectedPreset.inputKind === "text" ? prompt : "",
          width:
            selectedPreset.family === "direct" || selectedPreset.family === "template"
              ? width
              : null,
          height:
            selectedPreset.family === "upscale"
              ? upscaleHeight
              : selectedPreset.family === "direct" || selectedPreset.family === "template"
                ? height
                : null,
          seconds: selectedPreset.durations.length > 0 ? seconds : null,
          samplerSteps: selectedPreset.family === "direct" ? samplerSteps : null,
          interpolate: selectedPreset.family === "direct" ? interpolate : null,
          images: images.map((item) => item.ref),
          refVideos: refVideos.map((item) => item.ref),
          refAudios: refAudios.map((item) => item.ref),
          video: sourceVideo?.ref ?? null,
          turnstileToken: turnstileToken || undefined,
        }),
      });

      if (needsTurnstile) {
        setTurnstileToken(null);
        turnstileWidgetRef.current?.reset();
      }

      const result = (await response.json().catch(() => ({}))) as {
        data?: { job: H3VideoJobDTO; quota: VideoQuotaSummary };
        error?: string;
      };
      if (!response.ok || !result.data) {
        setError(result.error || "提交视频任务失败，请稍后重试");
        return;
      }

      setJobs((prev) => [result.data!.job, ...prev]);
      setQuota(result.data.quota);
      setSelectedId(result.data.job.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "网络异常，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelJob(jobId: string) {
    setError(null);
    setBusyJobId(jobId);
    try {
      const response = await fetch(`/api/video/jobs/${jobId}/cancel`, { method: "POST" });
      const result = (await response.json().catch(() => ({}))) as {
        data?: { job: H3VideoJobDTO; quota: VideoQuotaSummary };
        error?: string;
      };
      if (!response.ok || !result.data) {
        setError(result.error || "取消任务失败");
        return;
      }
      setJobs((prev) => prev.map((item) => (item.id === jobId ? result.data!.job : item)));
      setQuota(result.data.quota);
    } finally {
      setBusyJobId(null);
    }
  }

  async function handleDeleteJob(jobId: string) {
    setError(null);
    setBusyJobId(jobId);
    try {
      const response = await fetch(`/api/video/jobs/${jobId}`, { method: "DELETE" });
      const result = (await response.json().catch(() => ({}))) as {
        data?: { quota: VideoQuotaSummary };
        error?: string;
      };
      if (!response.ok || !result.data) {
        setError(result.error || "删除任务失败");
        return;
      }
      setJobs((prev) => {
        const remaining = prev.filter((item) => item.id !== jobId);
        if (selectedId === jobId) {
          setSelectedId(remaining[0]?.id ?? null);
        }
        return remaining;
      });
      setQuota(result.data.quota);
    } finally {
      setBusyJobId(null);
    }
  }

  function handleReuseJob(job: H3VideoJobDTO) {
    handleSelectMode(job.modeName);
    if (job.prompt) setPrompt(job.prompt);
    if (job.seconds) setSeconds(job.seconds);
    if (job.width && job.height) {
      setWidth(job.width);
      setHeight(job.height);
    }
    if (job.samplerSteps === 8 || job.samplerSteps === 20) {
      setSamplerSteps(job.samplerSteps);
    }
    if (typeof job.interpolate === "boolean") {
      setInterpolate(job.interpolate);
    }
    promptRef.current?.focus();
  }

  return (
    <div className="flex min-h-0 flex-1 w-full flex-col bg-[linear-gradient(180deg,#faf6ef_0%,#f2e9dc_100%)] lg:h-full lg:overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:overflow-hidden">
        <H3Composer
          ref={promptRef}
          presets={presets}
          selectedPreset={selectedPreset}
          onSelectMode={handleSelectMode}
          prompt={prompt}
          onChangePrompt={setPrompt}
          seconds={seconds}
          onChangeSeconds={setSeconds}
          width={width}
          height={height}
          onChangeSize={(w, h) => {
            setWidth(w);
            setHeight(h);
          }}
          upscaleHeight={upscaleHeight}
          onChangeUpscaleHeight={setUpscaleHeight}
          samplerSteps={samplerSteps}
          onChangeSamplerSteps={setSamplerSteps}
          interpolate={interpolate}
          onChangeInterpolate={setInterpolate}
          images={images}
          refVideos={refVideos}
          refAudios={refAudios}
          sourceVideo={sourceVideo}
          uploadingKind={uploadingKind}
          onUploadFiles={handleUploadFiles}
          onUpdateImageMeta={(index, patch) => {
            setImages((prev) =>
              prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
            );
          }}
          onRemoveImage={(index) => {
            const image = images[index];
            if (!image) return;
            revokePreviewUrl(image.previewUrl);
            setImages((prev) => prev.filter((item) => item !== image));
          }}
          onRemoveRefVideo={(idx) => setRefVideos((prev) => prev.filter((_, i) => i !== idx))}
          onRemoveRefAudio={(idx) => setRefAudios((prev) => prev.filter((_, i) => i !== idx))}
          onRemoveSourceVideo={() => setSourceVideo(null)}
          onInsertAssetTag={handleInsertAssetTag}
          quota={quota}
          r2Configured={r2Configured}
          configured={configured}
          promptAssistAvailable={promptAssistAvailable}
          hasSitePromptAssist={hasSitePromptAssist}
          submitting={submitting}
          canSubmit={canSubmit}
          error={error}
          onDismissError={() => setError(null)}
          onSubmit={handleSubmit}
          turnstileSlot={
            needsTurnstile && turnstile?.siteKey ? (
              <TurnstileWidget
                ref={turnstileWidgetRef}
                siteKey={turnstile.siteKey}
                onVerify={(token) => setTurnstileToken(token)}
                onExpire={() => setTurnstileToken(null)}
                onError={() => setTurnstileToken(null)}
              />
            ) : undefined
          }
        />

        <H3Stage
          job={selectedJob}
          busy={selectedJob ? busyJobId === selectedJob.id : false}
          r2Configured={r2Configured}
          onRefresh={() => {
            if (selectedJob) void syncSingleJob(selectedJob.id, { force: true });
          }}
          onCancel={() => {
            if (selectedJob) void handleCancelJob(selectedJob.id);
          }}
          onDelete={() => {
            if (selectedJob) void handleDeleteJob(selectedJob.id);
          }}
          onReuse={() => {
            if (selectedJob) handleReuseJob(selectedJob);
          }}
        />
      </div>

      <H3HistoryRail
        jobs={jobs}
        selectedId={selectedJob?.id ?? null}
        onSelect={setSelectedId}
      />
    </div>
  );
}
