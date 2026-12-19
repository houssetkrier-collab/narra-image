import { Role } from "@prisma/client";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockFailStalePendingGenerationJobs,
  mockGenCount,
  mockGenFindMany,
  mockH3Count,
  mockH3FindMany,
  mockPush,
  mockRefresh,
  mockRequireAdminRecord,
  mockToastError,
  mockToastSuccess,
} = vi.hoisted(() => ({
  mockFailStalePendingGenerationJobs: vi.fn(),
  mockGenCount: vi.fn(),
  mockGenFindMany: vi.fn(),
  mockH3Count: vi.fn(),
  mockH3FindMany: vi.fn(),
  mockPush: vi.fn(),
  mockRefresh: vi.fn(),
  mockRequireAdminRecord: vi.fn(),
  mockToastError: vi.fn(),
  mockToastSuccess: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    generationJob: {
      count: mockGenCount,
      findMany: mockGenFindMany,
    },
    h3VideoJob: {
      count: mockH3Count,
      findMany: mockH3FindMany,
    },
  },
}));

vi.mock("@/lib/server/current-user", () => ({
  requireAdminRecord: mockRequireAdminRecord,
}));

vi.mock("@/lib/generation/job-refund", () => ({
  failStalePendingGenerationJobs: mockFailStalePendingGenerationJobs,
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({
    push: mockPush,
    refresh: mockRefresh,
  }),
}));

vi.mock("@/components/admin/hooks/use-admin-toast", () => ({
  useAdminToast: () => ({
    error: mockToastError,
    info: vi.fn(),
    success: mockToastSuccess,
    warning: vi.fn(),
  }),
}));

import AdminGenerationsPage from "@/app/admin/generations/page";
import {
  H3VideoBoard,
  type H3VideoAdminJob,
} from "@/components/admin/generations/h3-video-board";
import { H3VideoSearchBar } from "@/components/admin/generations/h3-video-search-bar";

function makeH3Job(overrides: Partial<H3VideoAdminJob> = {}): H3VideoAdminJob {
  return {
    assetSummaryJson: {
      hasSourceVideo: false,
      images: 2,
      refAudios: 1,
      refVideos: 0,
    },
    createdAt: "2026-12-19T08:40:00.000Z",
    errorMessage: null,
    finishedAt: "2026-12-19T08:43:14.000Z",
    h3JobId: "120",
    hasUpstreamPoster: true,
    hasUpstreamVideo: true,
    height: 1280,
    id: "h3_job_1",
    modeKind: "preset",
    modeLabel: "图生视频 · 30s 竖屏",
    modeName: "i2v_30s_portrait",
    persistError: null,
    progressText: "",
    prompt: "@图片1 主角在霓虹雨夜回头微笑",
    r2PosterKey: "h3-videos/h3_job_1/poster.webp",
    r2VideoKey: "h3-videos/h3_job_1/video.mp4",
    seconds: 30,
    startedAt: "2026-12-19T08:40:10.000Z",
    status: "done",
    storageBackend: "r2",
    user: {
      email: "creator@example.com",
      nickname: "小星",
    },
    userId: "user_1",
    width: 720,
    ...overrides,
  };
}

describe("后台生成流水 H3 视频视图", () => {
  beforeEach(() => {
    mockFailStalePendingGenerationJobs.mockReset();
    mockGenCount.mockReset();
    mockGenFindMany.mockReset();
    mockH3Count.mockReset();
    mockH3FindMany.mockReset();
    mockPush.mockReset();
    mockRefresh.mockReset();
    mockRequireAdminRecord.mockReset();
    mockToastError.mockReset();
    mockToastSuccess.mockReset();

    mockGenCount.mockResolvedValue(0);
    mockGenFindMany.mockResolvedValue([]);
    mockH3Count.mockResolvedValue(0);
    mockH3FindMany.mockResolvedValue([]);
    mockRequireAdminRecord.mockResolvedValue({
      avatarUrl: null,
      credits: 100,
      email: "admin@example.com",
      id: "admin_1",
      nickname: null,
      role: Role.ADMIN,
    });
  });

  it("channel=h3 时按关键词、状态与 R2 存储筛选 H3VideoJob 且不查图片任务表", async () => {
    await AdminGenerationsPage({
      searchParams: Promise.resolve({
        channel: "h3",
        page: "2",
        q: " 120 ",
        status: "active",
        storage: "r2",
        view: "list",
      }),
    });

    expect(mockGenFindMany).not.toHaveBeenCalled();
    expect(mockFailStalePendingGenerationJobs).not.toHaveBeenCalled();
    expect(mockH3FindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          user: {
            select: {
              email: true,
              nickname: true,
            },
          },
        },
        orderBy: { createdAt: "desc" },
        skip: 20,
        take: 20,
        where: {
          AND: [
            {
              OR: [
                { id: { contains: "120", mode: "insensitive" } },
                { h3JobId: { contains: "120", mode: "insensitive" } },
                { prompt: { contains: "120", mode: "insensitive" } },
                { modeName: { contains: "120", mode: "insensitive" } },
                { modeLabel: { contains: "120", mode: "insensitive" } },
                { userId: { contains: "120", mode: "insensitive" } },
                {
                  user: {
                    is: {
                      OR: [
                        { email: { contains: "120", mode: "insensitive" } },
                        { nickname: { contains: "120", mode: "insensitive" } },
                      ],
                    },
                  },
                },
              ],
            },
            {
              status: {
                in: ["submitting", "pending", "queued", "running", "persisting"],
              },
            },
            {
              AND: [{ storageBackend: "r2" }, { r2VideoKey: { not: null } }],
            },
          ],
        },
      }),
    );
  });

  it("H3 搜索栏支持搜索、筛选与重置并保留 channel=h3", async () => {
    const user = userEvent.setup();
    render(
      <H3VideoSearchBar
        initialValue=""
        status=""
        storage=""
        view="list"
      />,
    );

    await user.type(
      screen.getByPlaceholderText(
        "搜索用户昵称、邮箱、任务 ID、H3 任务号、提示词或预设…",
      ),
      "霓虹",
    );
    await user.click(screen.getByRole("button", { name: "搜索" }));
    expect(mockPush).toHaveBeenLastCalledWith(
      "/admin/generations?channel=h3&view=list&q=%E9%9C%93%E8%99%B9",
    );

    await user.selectOptions(
      screen.getByLabelText("按 H3 视频存储状态筛选"),
      "r2",
    );
    expect(mockPush).toHaveBeenLastCalledWith(
      "/admin/generations?channel=h3&view=list&q=%E9%9C%93%E8%99%B9&storage=r2",
    );

    await user.click(screen.getByRole("button", { name: "重置筛选" }));
    expect(mockPush).toHaveBeenLastCalledWith(
      "/admin/generations?channel=h3&view=list",
    );
  });

  it("H3 卡片视图支持预览 R2 视频、隐藏已过期播放入口并可同步进行中任务", async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ data: {} }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const jobs: H3VideoAdminJob[] = [
      makeH3Job(),
      makeH3Job({
        assetSummaryJson: null,
        h3JobId: "88",
        id: "h3_expired",
        r2PosterKey: null,
        r2VideoKey: null,
        storageBackend: "expired",
      }),
      makeH3Job({
        assetSummaryJson: { hasSourceVideo: true, images: 0, refAudios: 0, refVideos: 1 },
        h3JobId: "125",
        id: "h3_running",
        progressText: "渲染中 65%",
        r2PosterKey: null,
        r2VideoKey: null,
        status: "running",
        storageBackend: "upstream",
      }),
    ];

    render(<H3VideoBoard jobs={jobs} view="card" />);

    expect(screen.getByText("R2 已归档")).toBeInTheDocument();
    expect(screen.getByText("图 2 · 音 1")).toBeInTheDocument();
    expect(screen.getByText("参视 1 · 源视频")).toBeInTheDocument();
    expect(screen.getAllByText("上游已过期").length).toBeGreaterThanOrEqual(1);
    expect(
      screen.queryByRole("button", { name: "播放 H3 视频 h3_expired" }),
    ).not.toBeInTheDocument();

    // Open preview modal for R2 archived video
    await user.click(screen.getByRole("button", { name: "播放 H3 视频 h3_job_1" }));
    expect(screen.getByText("H3 VIDEO PREVIEW")).toBeInTheDocument();
    const downloadLinks = screen.getAllByRole("link", { name: /下载/ });
    expect(
      downloadLinks.some(
        (el) =>
          el.getAttribute("href") ===
          "/api/video/jobs/h3_job_1/media?kind=video&download=1",
      ),
    ).toBe(true);

    // Trigger status sync for running job
    await user.click(screen.getByRole("button", { name: "同步 H3 状态 h3_running" }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/video/jobs/h3_running?force=1");
    });
    expect(mockToastSuccess).toHaveBeenCalledWith("已同步最新状态");
    expect(mockRefresh).toHaveBeenCalled();

    vi.unstubAllGlobals();
  });
});
