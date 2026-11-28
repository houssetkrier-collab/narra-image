// @vitest-environment node
import type { H3VideoJob } from "@prisma/client";
import { after } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { H3_DEFAULT_PRESETS, type VideoQuotaSummary } from "@/lib/h3-video/catalog";
import {
  cancelH3Job,
  createH3Job,
  deleteH3Job,
  downloadH3MediaBuffer,
  fetchH3Presets,
  getH3Job,
  getH3JobByRequestId,
  H3_MAX_VIDEO_DOWNLOAD_BYTES,
  openH3MediaStream,
  type H3UpstreamJob,
} from "@/lib/h3-video/client";
import { getH3VideoConfig, type ResolvedH3VideoConfig } from "@/lib/h3-video/config";
import { getVideoQuota, releaseVideoQuotaReservation, reserveVideoQuota } from "@/lib/h3-video/quota";
import { persistH3MediaStreamToR2 } from "@/lib/h3-video/r2-storage";
import {
  cancelUserH3VideoJob,
  deleteUserH3VideoJob,
  getAndSyncUserH3VideoJob,
  listUserH3VideoJobs,
  serializeH3VideoJob,
  submitH3VideoJob,
  syncH3VideoJobRecord,
} from "@/lib/h3-video/service";

const { jobs, transaction } = vi.hoisted(() => ({
  jobs: {
    create: vi.fn(),
    delete: vi.fn(),
    findMany: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    updateManyAndReturn: vi.fn(),
  },
  transaction: vi.fn(),
}));

vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { h3VideoJob: jobs, $transaction: transaction } }));
vi.mock("@/lib/moderation/check", () => ({ checkGenerationInput: vi.fn(async () => ({ allowed: true })) }));
vi.mock("@/lib/h3-video/client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/h3-video/client")>(),
  cancelH3Job: vi.fn(),
  createH3Job: vi.fn(),
  deleteH3Job: vi.fn(),
  downloadH3MediaBuffer: vi.fn(),
  fetchH3Presets: vi.fn(),
  getH3Job: vi.fn(),
  getH3JobByRequestId: vi.fn(),
  openH3MediaStream: vi.fn(),
}));
vi.mock("@/lib/h3-video/config", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/h3-video/config")>(),
  getH3VideoConfig: vi.fn(),
}));
vi.mock("@/lib/h3-video/quota", () => ({
  getVideoQuota: vi.fn(),
  releaseVideoQuotaReservation: vi.fn(),
  reserveVideoQuota: vi.fn(),
}));
vi.mock("@/lib/h3-video/r2-storage", () => ({ deleteR2Objects: vi.fn(), persistH3MediaStreamToR2: vi.fn() }));

const r2 = {
  endpoint: "https://r2.example.test",
  bucket: "h3",
  publicBaseUrl: "https://media.example.test/",
  accessKeyId: "test-access-key",
  secretAccessKey: "test-secret-key",
  source: "db" as const,
};
const config: ResolvedH3VideoConfig = {
  enabled: true,
  baseUrl: "https://h3.example.test",
  cardCode: "test-card",
  dailyLimitPerUser: 2,
  maxActivePerUser: 1,
  r2,
  promptAssistEnabled: false,
  promptAssist: null,
  updatedAt: null,
};
const quota: VideoQuotaSummary = {
  dateKey: "2026-11-28",
  dailyLimit: 2,
  dailyUsed: 1,
  dailyRemaining: 1,
  permanentRemaining: 0,
  totalRemaining: 1,
  activeCount: 1,
  maxActive: 1,
};

function makeJob(overrides: Partial<H3VideoJob> = {}): H3VideoJob {
  return {
    id: "job-1",
    userId: "owner",
    clientRequestId: "request-1",
    h3JobId: 42,
    modeKind: "preset",
    modeName: "standard",
    modeLabel: "15 秒横屏",
    prompt: "测试画面",
    width: 1344,
    height: 768,
    seconds: 15,
    samplerSteps: null,
    interpolate: null,
    assetSummaryJson: null,
    status: "done",
    progressText: "已完成",
    errorMessage: null,
    hasUpstreamVideo: true,
    hasUpstreamPoster: true,
    storageBackend: "upstream",
    r2VideoKey: null,
    r2VideoUrl: null,
    r2PosterKey: null,
    r2PosterUrl: null,
    persistError: null,
    startedAt: null,
    finishedAt: null,
    createdAt: new Date("2026-11-28T05:00:00Z"),
    updatedAt: new Date(),
    ...overrides,
  };
}

const storedMedia = {
  r2VideoKey: "h3/owner/job-1.mp4",
  r2VideoUrl: "https://old.example.test/job-1.mp4",
  r2PosterKey: "h3/owner/job-1.webp",
  r2PosterUrl: "https://old.example.test/job-1.webp",
};
const upstreamJob: H3UpstreamJob = {
  id: 42,
  status: "done",
  preset: "standard",
  workflow_id: "",
  prompt: "测试画面",
  width: 1344,
  height: 768,
  seconds: 15,
  sampler_steps: null,
  interpolate: null,
  progress: "",
  error: "",
  has_video: true,
  has_poster: true,
  created_at: "",
  started_at: "",
  finished_at: "",
  client_request_id: "request-1",
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getH3VideoConfig).mockResolvedValue(config);
  vi.mocked(getVideoQuota).mockResolvedValue(quota);
  jobs.updateMany.mockResolvedValue({ count: 1 });
  jobs.update.mockImplementation(async ({ data }) => makeJob(data));
});

afterEach(() => vi.restoreAllMocks());

describe("H3 video job serialization", () => {
  it("uses the current R2 config instead of a stale database URL", () => {
    const job = makeJob({ storageBackend: "r2", ...storedMedia });
    expect(serializeH3VideoJob(job, r2)).toMatchObject({
      videoUrl: "https://media.example.test/h3/owner/job-1.mp4",
      posterUrl: "https://media.example.test/h3/owner/job-1.webp",
    });
    for (const privateConfig of [{ ...r2, publicBaseUrl: "" }, null]) {
      expect(serializeH3VideoJob(job, privateConfig)).toMatchObject({
        videoUrl: "/api/video/jobs/job-1/media?kind=video",
        posterUrl: "/api/video/jobs/job-1/media?kind=poster",
      });
    }
    expect(serializeH3VideoJob(job)).toMatchObject({
      videoUrl: storedMedia.r2VideoUrl,
      posterUrl: storedMedia.r2PosterUrl,
    });
  });

  it("exposes upstream media during persistence but not after expiration", () => {
    const job = makeJob({ status: "persisting" });
    expect(serializeH3VideoJob(job, r2)).toMatchObject({
      hasVideo: true,
      hasPoster: true,
      videoUrl: "/api/video/jobs/job-1/media?kind=video",
      downloadUrl: "/api/video/jobs/job-1/media?kind=video&download=1",
    });
    expect(serializeH3VideoJob({ ...job, storageBackend: "expired" }, r2)).toMatchObject({
      hasVideo: false,
      hasPoster: false,
    });
  });
});

describe("H3 video job persistence", () => {
  it("claims and returns the playable job before streaming video to R2 in the after callback", async () => {
    const job = makeJob();
    const bytes = Uint8Array.of(1, 2, 3);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    });
    const poster = { buffer: Buffer.from("poster"), contentType: "image/webp" };
    vi.mocked(openH3MediaStream).mockResolvedValue({ stream, contentType: "video/mp4", contentLength: 3 });
    vi.mocked(downloadH3MediaBuffer).mockResolvedValue(poster);
    vi.mocked(persistH3MediaStreamToR2).mockImplementation(async (_config, input) => {
      const reader = input.videoStream.getReader();
      await expect(reader.read()).resolves.toEqual({ done: false, value: bytes });
      await expect(reader.read()).resolves.toMatchObject({ done: true });
      reader.releaseLock();
      return storedMedia;
    });

    const claimed = await syncH3VideoJobRecord(job, config);
    expect(claimed).toMatchObject({ status: "persisting", progressText: "正在后台转存到云端永久存储…" });
    expect(jobs.updateMany).toHaveBeenCalledWith({
      where: { id: job.id, r2VideoKey: null, status: { in: ["pending", "running", "done"] } },
      data: { status: "persisting", progressText: claimed.progressText },
    });
    expect(persistH3MediaStreamToR2).not.toHaveBeenCalled();
    expect(jobs.update).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledTimes(1);

    const work = vi.mocked(after).mock.calls[0][0];
    if (typeof work !== "function") throw new Error("Expected a deferred after callback");
    await work();
    expect(openH3MediaStream).toHaveBeenCalledWith(config.baseUrl, config.cardCode, job.h3JobId, "video");
    expect(downloadH3MediaBuffer).toHaveBeenCalledExactlyOnceWith(config.baseUrl, config.cardCode, job.h3JobId, "poster");
    expect(persistH3MediaStreamToR2).toHaveBeenCalledWith(r2, {
      userId: job.userId,
      jobId: job.id,
      videoStream: stream,
      videoContentType: "video/mp4",
      videoMaxBytes: H3_MAX_VIDEO_DOWNLOAD_BYTES,
      posterBytes: poster.buffer,
      posterContentType: poster.contentType,
    });
    expect(jobs.update).toHaveBeenCalledWith({
      where: { id: job.id },
      data: { status: "done", progressText: "已完成（已持久保存）", storageBackend: "r2", persistError: null, ...storedMedia },
    });
  });

  it("returns the current job without scheduling when a concurrent request claims it first", async () => {
    const job = makeJob();
    const alreadyClaimed = { ...job, status: "persisting" };
    jobs.updateMany.mockResolvedValue({ count: 0 });
    jobs.findUnique.mockResolvedValue(alreadyClaimed);

    await expect(syncH3VideoJobRecord(job, config)).resolves.toBe(alreadyClaimed);
    expect(after).not.toHaveBeenCalled();
  });

  it("does not overwrite an existing claim with a stale upstream snapshot", async () => {
    const running = makeJob({ status: "running" });
    const alreadyClaimed = makeJob({ status: "persisting" });
    vi.mocked(getH3Job).mockResolvedValue(upstreamJob);
    jobs.updateManyAndReturn.mockResolvedValue([]);
    jobs.findUnique.mockResolvedValue(alreadyClaimed);

    await expect(syncH3VideoJobRecord(running, config)).resolves.toBe(alreadyClaimed);
    expect(jobs.updateManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: running.id, status: "running", updatedAt: running.updatedAt },
    }));
    expect(after).not.toHaveBeenCalled();
  });

  it("falls back to upstream media on background failure outside a request context", async () => {
    const job = makeJob({ hasUpstreamPoster: false });
    const uploadError = "x".repeat(320);
    vi.mocked(after).mockImplementation(() => { throw new Error("No request context"); });
    vi.mocked(openH3MediaStream).mockResolvedValue({ stream: new ReadableStream(), contentType: "video/mp4", contentLength: null });
    vi.mocked(persistH3MediaStreamToR2).mockRejectedValue(new Error(uploadError));

    await expect(syncH3VideoJobRecord(job, config)).resolves.toMatchObject({ status: "persisting" });
    await vi.waitFor(() => expect(jobs.update).toHaveBeenCalledWith({
      where: { id: job.id },
      data: { status: "done", progressText: "已完成", storageBackend: "upstream", persistError: uploadError.slice(0, 300) },
    }));
    expect(downloadH3MediaBuffer).not.toHaveBeenCalled();
  });

  it("skips automatic retries until five minutes after the failure", async () => {
    const job = makeJob({ persistError: "Temporary R2 failure" });
    const now = vi.spyOn(Date, "now").mockReturnValue(job.updatedAt.getTime() + 299_999);
    jobs.findMany.mockResolvedValue([job]);

    await expect(syncH3VideoJobRecord(job, config)).resolves.toBe(job);
    await expect(listUserH3VideoJobs(job.userId)).resolves.toMatchObject({ jobs: [{ status: "done", hasVideo: true }] });
    expect(jobs.updateMany).not.toHaveBeenCalled();
    expect(getH3Job).not.toHaveBeenCalled();

    now.mockReturnValue(job.updatedAt.getTime() + 300_000);
    await expect(listUserH3VideoJobs(job.userId)).resolves.toMatchObject({ jobs: [{ status: "persisting" }] });
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("allows an explicit retry within the cooldown and returns the caller's quota", async () => {
    const job = makeJob({ persistError: "Temporary R2 failure" });
    jobs.findUnique.mockResolvedValue(job);

    await expect(getAndSyncUserH3VideoJob(job.id, "admin", true, { forcePersistRetry: true })).resolves.toMatchObject({
      job: { status: "persisting" }, quota,
    });
    expect(after).toHaveBeenCalledTimes(1);
    expect(getVideoQuota).toHaveBeenCalledWith("admin");
  });
});

describe("H3 video quota and job mutations", () => {
  it.each(["pending", "submitting", "running", "persisting"])("rejects deletion of %s jobs without refunding quota", async (status) => {
    const job = makeJob({ status });
    jobs.findUnique.mockResolvedValue(job);

    await expect(deleteUserH3VideoJob(job.id, job.userId, false)).rejects.toThrow("无法直接删除");
    expect(jobs.delete).not.toHaveBeenCalled();
    expect(releaseVideoQuotaReservation).not.toHaveBeenCalled();
  });

  it("deletes a completed job without refunding it and returns the caller's quota", async () => {
    const job = makeJob();
    jobs.findUnique.mockResolvedValue(job);
    vi.mocked(deleteH3Job).mockResolvedValue(undefined);

    await expect(deleteUserH3VideoJob(job.id, "admin", true)).resolves.toEqual({ quota });
    expect(jobs.delete).toHaveBeenCalledWith({ where: { id: job.id } });
    expect(releaseVideoQuotaReservation).not.toHaveBeenCalled();
    expect(getVideoQuota).toHaveBeenCalledWith("admin");
  });

  it("cancels a queued job and refunds its reservation but returns the caller's quota", async () => {
    const job = makeJob({ status: "pending" });
    jobs.findUnique.mockResolvedValue(job);
    jobs.updateManyAndReturn.mockResolvedValue([{ ...job, status: "cancelled" }]);
    vi.mocked(cancelH3Job).mockResolvedValue({ ...upstreamJob, status: "cancelled" });

    await expect(cancelUserH3VideoJob(job.id, "admin", true)).resolves.toMatchObject({ job: { status: "cancelled" }, quota });
    expect(releaseVideoQuotaReservation).toHaveBeenCalledWith(job.id);
    expect(getVideoQuota).toHaveBeenCalledWith("admin");
  });

  describe("after a transient submission failure", () => {
    const submissionError = new TypeError("upstream connection reset");
    const input = { userId: "owner", isAdmin: false, body: { modeName: "standard", prompt: "测试画面" } };
    const submittingJob = makeJob({ status: "submitting", h3JobId: null, hasUpstreamVideo: false, hasUpstreamPoster: false });

    beforeEach(() => {
      vi.mocked(fetchH3Presets).mockResolvedValue({ presets: H3_DEFAULT_PRESETS, source: "fallback" });
      vi.mocked(reserveVideoQuota).mockResolvedValue(quota);
      vi.mocked(createH3Job).mockRejectedValue(submissionError);
      transaction.mockImplementation(async (callback) => callback({ h3VideoJob: jobs }));
      jobs.create.mockResolvedValue(submittingJob);
      jobs.update.mockImplementation(async ({ data }) => ({ ...submittingJob, ...data }));
    });

    it("keeps the reservation and submitting status if the recovery lookup also fails", async () => {
      vi.mocked(getH3JobByRequestId).mockRejectedValue(new TypeError("network unreachable"));
      const progressText = "网络波动，正在确认上游排队状态…";

      await expect(submitH3VideoJob(input)).resolves.toMatchObject({ job: { status: "submitting", progressText }, quota });
      expect(jobs.update).toHaveBeenCalledExactlyOnceWith({ where: { id: submittingJob.id }, data: { progressText } });
      expect(releaseVideoQuotaReservation).not.toHaveBeenCalled();
    });

    it("refunds and rethrows only after the lookup confirms a 404", async () => {
      vi.mocked(getH3JobByRequestId).mockResolvedValue(null);

      await expect(submitH3VideoJob(input)).rejects.toBe(submissionError);
      expect(jobs.update).toHaveBeenCalledWith({
        where: { id: submittingJob.id },
        data: { status: "failed", errorMessage: submissionError.message, finishedAt: expect.any(Date) },
      });
      expect(releaseVideoQuotaReservation).toHaveBeenCalledExactlyOnceWith(submittingJob.id);
    });

    it("applies a recovered job without refunding the reservation", async () => {
      const recovered = { ...upstreamJob, status: "pending" as const, has_video: false, has_poster: false };
      vi.mocked(getH3JobByRequestId).mockResolvedValue(recovered);
      jobs.updateManyAndReturn.mockImplementation(async ({ data }) => [{ ...submittingJob, ...data }]);

      await expect(submitH3VideoJob(input)).resolves.toMatchObject({ job: { status: "pending", h3JobId: recovered.id }, quota });
      expect(releaseVideoQuotaReservation).not.toHaveBeenCalled();
    });
  });
});
