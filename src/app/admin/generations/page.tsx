import {
  GenerationClientSource,
  GenerationStatus,
  GenerationType,
  ProviderMode,
  type Prisma,
} from "@prisma/client";
import { Activity, Grid2X2, List } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AdminPagination } from "@/components/admin/admin-pagination";
import { CleanupFailedButton } from "@/components/admin/cleanup-failed-button";
import { GenerationSearchBar } from "@/components/admin/generation-search-bar";
import {
  buildGenerationsFilterUrl,
  buildH3GenerationsFilterUrl,
  type GenerationChannelTab,
  type GenerationModeFilter,
  type GenerationSourceFilter,
  type GenerationStatusFilter,
  type GenerationTypeFilter,
  type H3StatusFilter,
  type H3StorageFilter,
} from "@/components/admin/generations/filter-url";
import { GenerationChannelTabs } from "@/components/admin/generations/generation-channel-tabs";
import { GenerationsBoard } from "@/components/admin/generations/generations-board";
import { H3VideoBoard } from "@/components/admin/generations/h3-video-board";
import { H3VideoSearchBar } from "@/components/admin/generations/h3-video-search-bar";
import { AdminPageHeader } from "@/components/admin/ui/admin-page-header";
import { db } from "@/lib/db";
import { failStalePendingGenerationJobs } from "@/lib/generation/job-refund";
import { requireAdminRecord } from "@/lib/server/current-user";
import { getRequestAppOrigin } from "@/lib/server/request-origin";
import { imageAvailabilityInclude } from "@/lib/storage/image-availability";
import { presentGenerationImage } from "@/lib/storage/image-presentation";
import { projectGenerationSourceUrls } from "@/lib/storage/image-source-presentation";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;
const H3_ACTIVE_STATUSES = [
  "submitting",
  "pending",
  "queued",
  "running",
  "persisting",
];

type GenerationViewMode = "card" | "list";

function getParamValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function parseChannelTab(raw: string | undefined): GenerationChannelTab {
  return raw === "h3" ? "h3" : "image";
}

function parseStatusFilter(raw: string | undefined): GenerationStatusFilter {
  if (
    raw === "ALL" ||
    raw === "SUCCEEDED" ||
    raw === "ACTIVE" ||
    raw === "FAILED" ||
    raw === "COORDINATION"
  ) {
    return raw;
  }
  return "";
}

function parseTypeFilter(raw: string | undefined): GenerationTypeFilter {
  if (
    raw === "TEXT_TO_IMAGE" ||
    raw === "IMAGE_TO_IMAGE" ||
    raw === "TEXT_TO_VIDEO" ||
    raw === "IMAGE_TO_VIDEO"
  ) {
    return raw;
  }
  return "";
}

function parseSourceFilter(raw: string | undefined): GenerationSourceFilter {
  if (raw === "WEB" || raw === "API") return raw;
  return "";
}

function parseModeFilter(raw: string | undefined): GenerationModeFilter {
  if (raw === "BUILT_IN" || raw === "CUSTOM") return raw;
  return "";
}

function parseH3StatusFilter(raw: string | undefined): H3StatusFilter {
  if (
    raw === "done" ||
    raw === "active" ||
    raw === "failed" ||
    raw === "cancelled"
  ) {
    return raw;
  }
  return "";
}

function parseH3StorageFilter(raw: string | undefined): H3StorageFilter {
  if (
    raw === "r2" ||
    raw === "upstream" ||
    raw === "expired" ||
    raw === "persist_error"
  ) {
    return raw;
  }
  return "";
}

function ViewModeSwitch({
  cardHref,
  listHref,
  view,
}: {
  cardHref: string;
  listHref: string;
  view: GenerationViewMode;
}) {
  const modes: Array<{
    href: string;
    icon: typeof Grid2X2;
    label: string;
    value: GenerationViewMode;
  }> = [
    {
      href: cardHref,
      icon: Grid2X2,
      label: "卡片",
      value: "card",
    },
    {
      href: listHref,
      icon: List,
      label: "列表",
      value: "list",
    },
  ];

  return (
    <div className="inline-flex rounded-xl border border-[#e5dec9] bg-[#efeae2]/85 p-1">
      {modes.map((item) => {
        const Icon = item.icon;
        const active = item.value === view;
        return (
          <Link
            key={item.value}
            href={item.href}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition sm:text-sm ${
              active
                ? "border border-[#e5dec9]/90 bg-white font-semibold text-[#292524] shadow-[0_1px_3px_rgba(41,37,36,0.08)]"
                : "text-[#787068] hover:text-[#292524]"
            }`}
            aria-current={active ? "page" : undefined}
          >
            <Icon
              className={`size-3.5 ${active ? "text-[#c25934]" : "text-[#8c827a]"}`}
              aria-hidden
            />
            {item.label}
          </Link>
        );
      })}
    </div>
  );
}

export default async function AdminGenerationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  try {
    await requireAdminRecord();
  } catch {
    redirect("/login");
  }

  const params = await searchParams;
  const channel = parseChannelTab(getParamValue(params.channel));
  const page = Math.max(1, Number(getParamValue(params.page)) || 1);
  const viewParam = getParamValue(params.view);
  const view: GenerationViewMode = viewParam === "list" ? "list" : "card";
  const search = (getParamValue(params.q) ?? "").trim();

  const imageTabHref = buildGenerationsFilterUrl({ view });
  const h3TabHref = buildH3GenerationsFilterUrl({ view });

  if (channel === "h3") {
    const h3StatusFilter = parseH3StatusFilter(getParamValue(params.status));
    const h3StorageFilter = parseH3StorageFilter(getParamValue(params.storage));

    const h3SearchWhere: Prisma.H3VideoJobWhereInput = search
      ? {
          OR: [
            { id: { contains: search, mode: "insensitive" } },
            { h3JobId: { contains: search, mode: "insensitive" } },
            { prompt: { contains: search, mode: "insensitive" } },
            { modeName: { contains: search, mode: "insensitive" } },
            { modeLabel: { contains: search, mode: "insensitive" } },
            { userId: { contains: search, mode: "insensitive" } },
            {
              user: {
                is: {
                  OR: [
                    { email: { contains: search, mode: "insensitive" } },
                    { nickname: { contains: search, mode: "insensitive" } },
                  ],
                },
              },
            },
          ],
        }
      : {};

    const andClauses: Prisma.H3VideoJobWhereInput[] = [];
    if (search) andClauses.push(h3SearchWhere);

    if (h3StatusFilter === "done") {
      andClauses.push({ status: "done" });
    } else if (h3StatusFilter === "active") {
      andClauses.push({ status: { in: H3_ACTIVE_STATUSES } });
    } else if (h3StatusFilter === "failed") {
      andClauses.push({ status: "failed" });
    } else if (h3StatusFilter === "cancelled") {
      andClauses.push({ status: "cancelled" });
    }

    if (h3StorageFilter === "r2") {
      andClauses.push({
        AND: [{ storageBackend: "r2" }, { r2VideoKey: { not: null } }],
      });
    } else if (h3StorageFilter === "upstream") {
      andClauses.push({ storageBackend: "upstream" });
    } else if (h3StorageFilter === "expired") {
      andClauses.push({ storageBackend: "expired" });
    } else if (h3StorageFilter === "persist_error") {
      andClauses.push({ persistError: { not: null } });
    }

    const visibleWhere: Prisma.H3VideoJobWhereInput =
      andClauses.length === 0
        ? {}
        : andClauses.length === 1
          ? andClauses[0]!
          : { AND: andClauses };

    const withH3Search = (
      where: Prisma.H3VideoJobWhereInput,
    ): Prisma.H3VideoJobWhereInput =>
      search ? { AND: [h3SearchWhere, where] } : where;

    const [
      h3Jobs,
      totalCount,
      activeCount,
      r2Count,
      allH3TotalCount,
      allH3ActiveCount,
    ] = await Promise.all([
      db.h3VideoJob.findMany({
        include: {
          user: {
            select: {
              email: true,
              nickname: true,
            },
          },
        },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        where: visibleWhere,
      }),
      db.h3VideoJob.count({ where: visibleWhere }),
      db.h3VideoJob.count({
        where: withH3Search({ status: { in: H3_ACTIVE_STATUSES } }),
      }),
      db.h3VideoJob.count({
        where: withH3Search({
          AND: [{ storageBackend: "r2" }, { r2VideoKey: { not: null } }],
        }),
      }),
      db.h3VideoJob.count(),
      db.h3VideoJob.count({
        where: { status: { in: H3_ACTIVE_STATUSES } },
      }),
    ]);

    const totalPages = Math.ceil(totalCount / PAGE_SIZE);
    const hasExtraFilters = Boolean(h3StatusFilter || h3StorageFilter);

    const extraParams: Record<string, string> = {
      channel: "h3",
      view,
    };
    if (search) extraParams.q = search;
    if (h3StatusFilter) extraParams.status = h3StatusFilter;
    if (h3StorageFilter) extraParams.storage = h3StorageFilter;

    return (
      <main className="pb-16">
        <section
          className={`mx-auto grid gap-6 px-5 pt-7 md:px-8 ${
            view === "list" ? "max-w-[92rem]" : "max-w-7xl"
          }`}
        >
          <AdminPageHeader
            eyebrow="Generations & Diagnostics"
            icon={Activity}
            title="生成流水与排障"
            description={`查看全站 H3 视频生成记录，支持在线播放、下载 MP4、同步状态与 R2 归档查看。当前筛选命中 ${totalCount} 条（进行中 ${activeCount} 条 · R2 已归档 ${r2Count} 条）。`}
            actions={
              <ViewModeSwitch
                cardHref={buildH3GenerationsFilterUrl({
                  page,
                  q: search,
                  status: h3StatusFilter,
                  storage: h3StorageFilter,
                  view: "card",
                })}
                listHref={buildH3GenerationsFilterUrl({
                  page,
                  q: search,
                  status: h3StatusFilter,
                  storage: h3StorageFilter,
                  view: "list",
                })}
                view={view}
              />
            }
          />

          <GenerationChannelTabs
            activeChannel="h3"
            h3ActiveCount={allH3ActiveCount}
            h3TotalCount={allH3TotalCount}
            imageHref={imageTabHref}
            h3Href={h3TabHref}
          />

          <H3VideoSearchBar
            initialValue={search}
            status={h3StatusFilter}
            storage={h3StorageFilter}
            view={view}
          />

          {h3Jobs.length > 0 ? (
            <H3VideoBoard jobs={h3Jobs} view={view} />
          ) : (
            <div className="studio-card rounded-2xl border border-dashed border-[var(--line)] p-10 text-center text-sm text-[var(--ink-soft)]">
              {search || hasExtraFilters
                ? "没有符合当前检索与筛选条件的 H3 视频记录。"
                : "暂无 H3 视频生成记录。"}
            </div>
          )}

          <AdminPagination
            currentPage={page}
            totalPages={totalPages}
            basePath="/admin/generations"
            extraParams={extraParams}
          />
        </section>
      </main>
    );
  }

  const statusFilter = parseStatusFilter(getParamValue(params.status));
  const typeFilter = parseTypeFilter(getParamValue(params.type));
  const sourceFilter = parseSourceFilter(getParamValue(params.source));
  const modeFilter = parseModeFilter(getParamValue(params.mode));

  await failStalePendingGenerationJobs();

  const searchWhere: Prisma.GenerationJobWhereInput = search
    ? {
        OR: [
          { id: { contains: search, mode: "insensitive" } },
          { model: { contains: search, mode: "insensitive" } },
          { prompt: { contains: search, mode: "insensitive" } },
          { userId: { contains: search, mode: "insensitive" } },
          {
            user: {
              is: {
                OR: [
                  { email: { contains: search, mode: "insensitive" } },
                  { nickname: { contains: search, mode: "insensitive" } },
                ],
              },
            },
          },
        ],
      }
    : {};

  const withSearch = (
    where: Prisma.GenerationJobWhereInput,
  ): Prisma.GenerationJobWhereInput =>
    search ? { AND: [searchWhere, where] } : where;

  const defaultStatusClause: Prisma.GenerationJobWhereInput = {
    OR: [
      {
        status: {
          in: [
            GenerationStatus.SUCCEEDED,
            GenerationStatus.PENDING,
            GenerationStatus.PROCESSING,
          ],
        },
      },
      {
        contractVersion: { gte: 1 },
        handoffState: "UNKNOWN",
        status: GenerationStatus.FAILED,
      },
    ],
  };

  const hasExtraFilters = Boolean(
    statusFilter || typeFilter || sourceFilter || modeFilter,
  );

  let visibleWhere: Prisma.GenerationJobWhereInput;
  if (!hasExtraFilters) {
    // Preserve exact query shape when no extra filter parameters are active
    visibleWhere = withSearch(defaultStatusClause);
  } else {
    const andClauses: Prisma.GenerationJobWhereInput[] = [];
    if (search) andClauses.push(searchWhere);

    if (statusFilter === "") {
      andClauses.push(defaultStatusClause);
    } else if (statusFilter === "SUCCEEDED") {
      andClauses.push({ status: GenerationStatus.SUCCEEDED });
    } else if (statusFilter === "ACTIVE") {
      andClauses.push({
        status: { in: [GenerationStatus.PENDING, GenerationStatus.PROCESSING] },
      });
    } else if (statusFilter === "FAILED") {
      andClauses.push({ status: GenerationStatus.FAILED });
    } else if (statusFilter === "COORDINATION") {
      andClauses.push({
        contractVersion: { gte: 1 },
        handoffState: "UNKNOWN",
        status: GenerationStatus.FAILED,
      });
    }

    if (typeFilter) {
      andClauses.push({ generationType: typeFilter as GenerationType });
    }
    if (sourceFilter) {
      andClauses.push({ clientSource: sourceFilter as GenerationClientSource });
    }
    if (modeFilter) {
      andClauses.push({ providerMode: modeFilter as ProviderMode });
    }

    visibleWhere =
      andClauses.length === 0
        ? {}
        : andClauses.length === 1
          ? andClauses[0]!
          : { AND: andClauses };
  }

  const coordinationWhere = withSearch({
    contractVersion: { gte: 1 },
    handoffState: "UNKNOWN",
    status: GenerationStatus.FAILED,
  });
  const pendingWhere = withSearch({
    status: { in: [GenerationStatus.PENDING, GenerationStatus.PROCESSING] },
  });

  const [
    storedJobs,
    totalCount,
    failedCount,
    pendingCount,
    coordinationCount,
    h3TotalCount,
    h3ActiveCount,
  ] = await Promise.all([
    db.generationJob.findMany({
      include: {
        images: {
          include: imageAvailabilityInclude,
          orderBy: { createdAt: "asc" },
        },
        user: {
          select: {
            email: true,
            nickname: true,
          },
        },
        videos: {
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      where: visibleWhere,
    }),
    db.generationJob.count({ where: visibleWhere }),
    db.generationJob.count({
      where: {
        attempts: { none: {} },
        contractVersion: { lt: 1 },
        status: GenerationStatus.FAILED,
      },
    }),
    db.generationJob.count({ where: pendingWhere }),
    db.generationJob.count({ where: coordinationWhere }),
    db.h3VideoJob?.count ? db.h3VideoJob.count() : Promise.resolve(undefined),
    db.h3VideoJob?.count
      ? db.h3VideoJob.count({
          where: { status: { in: H3_ACTIVE_STATUSES } },
        })
      : Promise.resolve(0),
  ]);

  const appOrigin = await getRequestAppOrigin();
  const jobs = await projectGenerationSourceUrls(
    storedJobs.map((job) => ({
      ...job,
      images: job.images.map(({ mediaAsset, ...image }) => ({
        ...image,
        ...presentGenerationImage({ ...image, mediaAsset }, appOrigin),
      })),
    })),
    undefined,
    appOrigin,
  );
  const totalPages = Math.ceil(totalCount / PAGE_SIZE);

  const extraParams: Record<string, string> = { view };
  if (search) extraParams.q = search;
  if (statusFilter) extraParams.status = statusFilter;
  if (typeFilter) extraParams.type = typeFilter;
  if (sourceFilter) extraParams.source = sourceFilter;
  if (modeFilter) extraParams.mode = modeFilter;

  return (
    <main className="pb-16">
      <section
        className={`mx-auto grid gap-6 px-5 pt-7 md:px-8 ${
          view === "list" ? "max-w-[92rem]" : "max-w-7xl"
        }`}
      >
        <AdminPageHeader
          eyebrow="Generations & Diagnostics"
          icon={Activity}
          title="生成流水与排障"
          description={`查看生成记录，点击「排障」可查看只读重试轨迹与上游请求 ID。当前筛选命中 ${totalCount} 条（生成中 ${pendingCount} 条 · 需人工协调 ${coordinationCount} 条）。`}
          actions={
            <ViewModeSwitch
              cardHref={buildGenerationsFilterUrl({
                mode: modeFilter,
                page,
                q: search,
                source: sourceFilter,
                status: statusFilter,
                type: typeFilter,
                view: "card",
              })}
              listHref={buildGenerationsFilterUrl({
                mode: modeFilter,
                page,
                q: search,
                source: sourceFilter,
                status: statusFilter,
                type: typeFilter,
                view: "list",
              })}
              view={view}
            />
          }
        />

        <GenerationChannelTabs
          activeChannel="image"
          h3ActiveCount={h3ActiveCount}
          h3TotalCount={h3TotalCount}
          imageHref={imageTabHref}
          h3Href={h3TabHref}
        />

        <GenerationSearchBar
          initialValue={search}
          mode={modeFilter}
          source={sourceFilter}
          status={statusFilter}
          type={typeFilter}
          view={view}
        />

        <CleanupFailedButton failedCount={failedCount} />

        {jobs.length > 0 ? (
          <GenerationsBoard jobs={jobs} view={view} />
        ) : (
          <div className="studio-card rounded-2xl border border-dashed border-[var(--line)] p-10 text-center text-sm text-[var(--ink-soft)]">
            {search || hasExtraFilters
              ? "没有符合当前检索与筛选条件的生成记录。"
              : "暂无生成记录。"}
          </div>
        )}

        <AdminPagination
          currentPage={page}
          totalPages={totalPages}
          basePath="/admin/generations"
          extraParams={extraParams}
        />
      </section>
    </main>
  );
}
